import prisma from '../utils/prisma'
import { createTransporter, getCustomerFacingEmail, getSenderDisplayName } from '../utils/email'
import { validateWhatsAppDeliveryPolicy } from '../utils/whatsapp-policy'
import axios from 'axios'

interface NotificationPayload {
  userId: string
  title: string
  message: string
  channel?: 'EMAIL' | 'WHATSAPP' | 'IN_APP'
  metadata?: Record<string, any>
}

// ============================================
// Create in-app notification
// ============================================
export const createNotification = async (payload: NotificationPayload) => {
  return prisma.notification.create({
    data: {
      userId: payload.userId,
      title: payload.title,
      message: payload.message,
      channel: payload.channel || 'IN_APP',
      metadata: payload.metadata,
    },
  })
}

// ============================================
// Bulk notify multiple users
// ============================================
export const notifyUsers = async (userIds: string[], title: string, message: string) => {
  return prisma.notification.createMany({
    data: userIds.map(userId => ({ userId, title, message, channel: 'IN_APP' as const })),
  })
}

// ============================================
// Notify all admins and sales managers
// ============================================
export const notifyManagers = async (title: string, message: string) => {
  const managers = await prisma.user.findMany({
    where: { role: { in: ['SUPER_ADMIN', 'ADMIN', 'SALES_MANAGER'] }, isActive: true },
    select: { id: true },
  })
  const userIds = managers.map(m => m.id)
  return notifyUsers(userIds, title, message)
}

export const notifyManagersOfNewLeads = async (
  leads: Array<{ id: string; name: string; mobile: string; source: string }>,
) => {
  if (!leads.length) return { count: 0 }

  try {
    const managers = await prisma.user.findMany({
      where: { role: { in: ['SUPER_ADMIN', 'ADMIN', 'SALES_MANAGER'] }, isActive: true },
      select: { id: true },
    })
    if (!managers.length) {
      console.warn('[Notifications] No active managers to notify for new leads')
      return { count: 0 }
    }

    const notifications = managers.flatMap(({ id: userId }) => leads.map(lead => ({
      userId,
      title: 'New Lead Received',
      message: `${lead.name} (${lead.mobile}) received from ${lead.source.replace(/_/g, ' ')}`,
      channel: 'IN_APP' as const,
      metadata: { leadId: lead.id, source: lead.source },
    })))
    let count = 0
    for (let offset = 0; offset < notifications.length; offset += 500) {
      const result = await prisma.notification.createMany({ data: notifications.slice(offset, offset + 500) })
      count += result.count
    }
    return { count }
  } catch (error) {
    console.error('[Notifications] Failed to notify managers of new leads', error instanceof Error ? error.name : 'unknown error')
    return { count: 0, error: true }
  }
}

// ============================================
// Email notification
// ============================================
export const sendEmailNotification = async (
  to: string,
  subject: string,
  body: string
) => {
  try {
    const transporter = await createTransporter()
    const fromEmail = await getCustomerFacingEmail()
    const fromName = await getSenderDisplayName()

    await transporter.sendMail({
      from: `"${fromName}" <${fromEmail}>`,
      to,
      subject,
      html: body,
    })
    return { success: true }
  } catch (error) {
    console.error('Email notification failed:', error)
    return { success: false, error }
  }
}

// ============================================
// WhatsApp notification
// ============================================
export const sendWhatsAppNotification = async (to: string, message: string) => {
  try {
    const hasTemplate = !!(process.env.WHATSAPP_TEMPLATE_NAME || process.env.TWILIO_WHATSAPP_TEMPLATE_SID || process.env.TWILIO_TEMPLATE_SID)
    const allowRawText = process.env.ALLOW_RAW_WHATSAPP === 'true' || process.env.WHATSAPP_ALLOW_RAW_TEXT === 'true'

    validateWhatsAppDeliveryPolicy({ provider: 'META', hasTemplate, allowRawText })

    const response = await axios.post(
      `https://graph.facebook.com/v18.0/${process.env.WHATSAPP_PHONE_ID}/messages`,
      {
        messaging_product: 'whatsapp',
        to: to.replace(/\D/g, ''),
        type: 'text',
        text: { body: message },
      },
      {
        headers: {
          Authorization: `Bearer ${process.env.WHATSAPP_ACCESS_TOKEN}`,
          'Content-Type': 'application/json',
        },
      }
    )
    return { success: true, data: response.data }
  } catch (error: any) {
    const detail = error?.response?.data?.error?.message || error?.response?.data?.message || error?.message
    console.error('WhatsApp notification failed:', detail)
    return { success: false, error: detail }
  }
}

// ============================================
// Followup reminder service
// ============================================
export const getIndiaCalendarDayRange = (now: Date) => {
  const date = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now)
  const start = new Date(`${date}T00:00:00+05:30`)
  return {
    date,
    start,
    end: new Date(start.getTime() + 24 * 60 * 60 * 1000),
  }
}

export const sendFollowupReminders = async () => {
  const now = new Date()
  const { date, start, end } = getIndiaCalendarDayRange(now)
  const leads = await prisma.lead.findMany({
    where: {
      nextFollowupDate: { gte: start, lt: end },
      isActive: true,
      status: { notIn: ['BOOKED', 'OPPORTUNITY_CLOSED', 'OPPORTUNITY_NOT_INTERESTED'] },
      assignedToId: { not: null },
      followupReminderSentAt: null,
    },
    select: { id: true, name: true, mobile: true, status: true, assignedToId: true },
  })

  let count = 0
  for (const lead of leads) {
    const userId = lead.assignedToId
    if (!userId) continue
    const sent = await prisma.$transaction(async transaction => {
      const claimed = await transaction.lead.updateMany({
        where: {
          id: lead.id,
          isActive: true,
          assignedToId: userId,
          status: { notIn: ['BOOKED', 'OPPORTUNITY_CLOSED', 'OPPORTUNITY_NOT_INTERESTED'] },
          nextFollowupDate: { gte: start, lt: end },
          followupReminderSentAt: null,
        },
        data: { followupReminderSentAt: now },
      })
      if (!claimed.count) return false
      await transaction.notification.create({
        data: {
          userId,
          title: 'Follow-up Reminder',
          message: `Follow-up due today for ${lead.name} (${lead.mobile}) — Status: ${lead.status}`,
          metadata: { leadId: lead.id, followupDate: date },
        },
      })
      return true
    })
    if (sent) count++
  }

  return { count }
}

// ============================================
// Payment due reminder service
// ============================================
export const sendPaymentDueReminders = async () => {
  const overdueBookings = await prisma.booking.findMany({
    where: { dueAmount: { gt: 0 } },
    include: {
      customer: { select: { name: true, mobile: true, email: true } },
      inventory: { select: { unitNumber: true } },
    },
  })

  const admins = await prisma.user.findMany({
    where: { role: { in: ['SUPER_ADMIN', 'ADMIN', 'ACCOUNTS'] }, isActive: true },
    select: { id: true },
  })

  if (overdueBookings.length > 0 && admins.length > 0) {
    await notifyUsers(
      admins.map(a => a.id),
      'Payment Due Alert',
      `${overdueBookings.length} bookings have outstanding payments. Total due: ₹${overdueBookings.reduce((s, b) => s + b.dueAmount, 0).toLocaleString('en-IN')}`
    )
  }

  return { count: overdueBookings.length }
}

// ============================================
// New lead assigned notification
// ============================================
export const notifyLeadAssignment = async (
  assignedToId: string,
  leadName: string,
  leadId: string
) => {
  return createNotification({
    userId: assignedToId,
    title: 'New Lead Assigned',
    message: `${leadName} has been assigned to you. Follow up within 2 hours.`,
    channel: 'IN_APP',
    metadata: { leadId },
  })
}

// ============================================
// Booking confirmation notification
// ============================================
export const notifyBookingCreated = async (
  booking: { id: string; bookingNumber: string; totalAmount: number },
  customerName: string,
  unitNumber: string
) => {
  return notifyManagers(
    'New Booking Confirmed! 🎉',
    `${customerName} has booked Unit ${unitNumber} for ${booking.totalAmount.toLocaleString('en-IN')}. Booking: ${booking.bookingNumber}`
  )
}
