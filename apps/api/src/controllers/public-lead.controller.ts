import { Request, Response } from 'express'
import { z } from 'zod'
import prisma from '../utils/prisma'
import { notifyManagersOfNewLeads } from '../services/notification.service'
import { assignProjectLeadRoundRobin } from '../services/project-lead-routing'
import { findActiveLeadDuplicate, markLeadAsDuplicate } from '../services/lead-duplicate.service'

const leadCaptureSchema = z.object({
  fullName: z.string().trim().min(2).max(120),
  phoneNumber: z.string().trim().min(10).max(20),
  emailAddress: z.string().trim().email().max(254),
  website: z.string().optional(),
})

const aaroviaContactLeadSchema = z.object({
  name: z.string().trim().min(2).max(120),
  mobile: z.string().trim().min(10).max(20).optional(),
  phone: z.string().trim().min(10).max(20).optional(),
  email: z.union([
    z.string().trim().email().max(254),
    z.literal(''),
    z.null(),
  ]).optional(),
  remarks: z.string().trim().max(4000).nullable().optional(),
  message: z.string().trim().max(4000).nullable().optional(),
  formType: z.string().trim().max(50).optional(),
  source: z.string().trim().max(50).optional(),
  consent: z.literal(true),
  consentText: z.string().trim().max(1000).optional(),
}).refine(data => Boolean(data.mobile || data.phone), { path: ['mobile'] })
  .transform(data => ({
    name: data.name,
    mobile: data.mobile ?? data.phone ?? '',
    email: data.email,
    remarks: data.remarks ?? data.message,
    formType: data.formType ?? data.source,
    consent: data.consent,
    consentText: data.consentText,
  }))

export const parseAaroviaContactLead = (body: unknown) => aaroviaContactLeadSchema.safeParse(body)

export const normalizeIndianMobile = (value: string) => {
  let digits = value.replace(/\D/g, '')
  if (digits.length === 11 && digits.startsWith('0')) digits = digits.slice(1)
  if (digits.length === 12 && digits.startsWith('91')) digits = digits.slice(2)
  return /^[6-9]\d{9}$/.test(digits) ? `+91${digits}` : null
}

const HARA_PROJECT_NAMES = ['Hara Rassai Vijayam', 'Hara Vijayam'] as const

export const findHaraProject = <T extends { id: string; name: string }>(projects: T[]) =>
  HARA_PROJECT_NAMES
    .map(name => projects.find(project => project.name.trim().toLowerCase() === name.toLowerCase()))
    .find(Boolean)

export const captureWebsiteLead = async (req: Request, res: Response) => {
  const parsed = leadCaptureSchema.safeParse(req.body)
  if (!parsed.success) {
    return res.status(400).json({
      success: false,
      message: 'Enter a valid name, 10-digit Indian mobile number and email address.',
    })
  }

  if (parsed.data.website?.trim()) {
    return res.status(200).json({ success: true, message: 'Thank you! We will get in touch with you shortly.' })
  }

  const mobile = normalizeIndianMobile(parsed.data.phoneNumber)
  if (!mobile) {
    return res.status(400).json({ success: false, message: 'Enter a valid 10-digit Indian mobile number.' })
  }

  try {
    const projects = await prisma.project.findMany({
      where: { name: { in: [...HARA_PROJECT_NAMES], mode: 'insensitive' }, isActive: true },
      select: { id: true, name: true },
    })
    const project = findHaraProject(projects)

    if (!project) {
      console.error('[Public Lead] Hara Rassai Vijayam project is not configured')
      return res.status(503).json({ success: false, message: 'Lead capture is temporarily unavailable.' })
    }

    const result = await prisma.$transaction(async (transaction) => {
      const duplicate = await findActiveLeadDuplicate(transaction, mobile)
      if (duplicate) {
        return {
          duplicate: true,
          lead: await markLeadAsDuplicate(transaction, duplicate.id, 'WEBSITE'),
        }
      }

      const assignedToId = await assignProjectLeadRoundRobin(transaction, project.id)
      const createdLead = await transaction.lead.create({
        data: {
          name: parsed.data.fullName,
          mobile,
          email: parsed.data.emailAddress.toLowerCase(),
          source: 'WEBSITE',
          status: 'NEW',
          projectId: project.id,
          assignedToId,
          remarks: 'Callback request submitted from www.hararassai.aaroviagroup.com',
        },
        select: { id: true },
      })

      await transaction.activity.create({
        data: {
          leadId: createdLead.id,
          type: 'LEAD_CREATED',
          description: 'Lead captured from Hara Rassai website form',
          metadata: { source: 'WEBSITE', projectId: project.id },
        },
      })

      return { duplicate: false, lead: createdLead }
    })

    if (!result.duplicate) {
      await notifyManagersOfNewLeads([{
        id: result.lead.id,
        name: parsed.data.fullName,
        mobile,
        source: 'WEBSITE',
      }])
    }
    return res.status(result.duplicate ? 200 : 201).json({
      success: true,
      message: 'Thank you! We will get in touch with you shortly.',
      data: { id: result.lead.id, duplicate: result.duplicate },
    })
  } catch (error) {
    console.error('[Public Lead] Failed to capture website lead', error)
    return res.status(500).json({ success: false, message: 'Unable to submit your request. Please try again.' })
  }
}

export const captureAaroviaContactLead = async (req: Request, res: Response) => {
  const parsed = parseAaroviaContactLead(req.body)
  if (!parsed.success) {
    return res.status(400).json({
      success: false,
      message: 'Enter a valid name and Indian mobile number, and accept the consent checkbox.',
    })
  }

  const mobile = normalizeIndianMobile(parsed.data.mobile)
  if (!mobile) {
    return res.status(400).json({ success: false, message: 'Enter a valid 10-digit Indian mobile number.' })
  }

  try {
    const projects = await prisma.project.findMany({
      where: { name: { in: ['Aarovia Group Website'], mode: 'insensitive' }, isActive: true },
      select: { id: true, name: true },
    })
    const project = projects.find(candidate => candidate.name.trim().toLowerCase() === 'aarovia group website')

    if (!project) {
      console.error('[Aarovia Contact Lead] Aarovia Group Website project is not configured or active')
      return res.status(503).json({ success: false, message: 'Lead capture is temporarily unavailable.' })
    }

    const result = await prisma.$transaction(async transaction => {
      const duplicate = await findActiveLeadDuplicate(transaction, mobile)
      if (duplicate) {
        return {
          duplicate: true,
          lead: await markLeadAsDuplicate(transaction, duplicate.id, 'WEBSITE'),
        }
      }

      const assignedToId = await assignProjectLeadRoundRobin(transaction, project.id)
      const createdLead = await transaction.lead.create({
        data: {
          name: parsed.data.name,
          mobile,
          email: parsed.data.email?.trim().toLowerCase() || null,
          source: 'WEBSITE',
          status: 'NEW',
          projectId: project.id,
          assignedToId,
          remarks: parsed.data.remarks || 'Contact request submitted from www.aaroviagroup.com',
        },
        select: { id: true },
      })

      await transaction.activity.create({
        data: {
          leadId: createdLead.id,
          type: 'LEAD_CREATED',
          description: 'Lead captured from Aarovia Group contact form',
          metadata: {
            source: 'WEBSITE',
            projectId: project.id,
            formType: parsed.data.formType || 'contact',
            consent: parsed.data.consent,
            consentText: parsed.data.consentText || null,
          },
        },
      })
      return { duplicate: false, lead: createdLead }
    })

    if (!result.duplicate) {
      await notifyManagersOfNewLeads([{
        id: result.lead.id,
        name: parsed.data.name,
        mobile,
        source: 'WEBSITE',
      }])
    }

    return res.status(result.duplicate ? 200 : 201).json({
      success: true,
      message: 'Thank you! Your enquiry was received. Our team will contact you shortly.',
      data: { id: result.lead.id, duplicate: result.duplicate },
    })
  } catch (error) {
    console.error('[Aarovia Contact Lead] Failed to capture contact form lead', error)
    return res.status(500).json({ success: false, message: 'Unable to submit your enquiry. Please try again.' })
  }
}
