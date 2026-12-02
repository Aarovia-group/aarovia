import type { Prisma } from '@prisma/client'

export const normalizeLeadMobile = (value: string) => {
  const trimmed = value.trim()
  const digits = trimmed.replace(/\D/g, '')
  if (/^[6-9]\d{9}$/.test(digits)) return `+91${digits}`
  if (/^0[6-9]\d{9}$/.test(digits)) return `+91${digits.slice(1)}`
  if (/^91[6-9]\d{9}$/.test(digits)) return `+${digits}`
  if (trimmed.startsWith('+') && digits.length >= 8 && digits.length <= 15) return `+${digits}`
  return trimmed
}

export const findActiveLeadDuplicate = async (
  transaction: Prisma.TransactionClient,
  mobile: string,
) => {
  const normalizedMobile = normalizeLeadMobile(mobile)
  await transaction.$queryRaw`SELECT 1 AS locked FROM (SELECT pg_advisory_xact_lock(hashtextextended(${normalizedMobile}, 0))) AS advisory_lock`
  return transaction.lead.findFirst({
    where: { mobile: normalizedMobile, isActive: true },
    select: { id: true },
  })
}

export const markLeadAsDuplicate = async (
  transaction: Prisma.TransactionClient,
  leadId: string,
  source: string,
  userId?: string,
) => {
  const lead = await transaction.lead.update({
    where: { id: leadId },
    data: { isDuplicate: true },
    select: { id: true, name: true, mobile: true, source: true, status: true },
  })
  await transaction.activity.create({
    data: {
      leadId,
      userId,
      type: 'DUPLICATE_DETECTED',
      description: 'A repeat lead submission was matched to this existing lead.',
      metadata: { source },
    },
  })
  return lead
}
