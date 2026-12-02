import { PrismaClient, IncomingCallChannel } from '@prisma/client'

const prisma = new PrismaClient()

const routes = [
  { did: '9071126875', projects: ['Hara Rassai Vijayam', 'Hara Vijayam', 'Hara Rassai Vijayam - Digital'], channel: 'DIGITAL', agents: ['Vinod'], outgoingDid: '8071439257' },
  { did: '9071126947', projects: ['Hara Rassai Vijayam', 'Hara Vijayam', 'Hara Rassai Vijayam - ATL/BTL'], channel: 'ATL_BTL', agents: ['Vinod'], outgoingDid: '8071439583' },
  { did: '9071127087', projects: ['Lake Estate', 'Lake Estate - Digital'], channel: 'DIGITAL', agents: ['Chirag', 'Amar', 'Santhosh'], outgoingDid: '8071439584' },
  { did: '9071127140', projects: ['Lake Estate', 'Lake Estate - ATL/BTL'], channel: 'ATL_BTL', agents: ['Chirag', 'Amar', 'Santhosh'], outgoingDid: '8071439584' },
  { did: '9071127154', projects: ['Primia', 'SA Global - Primia', 'SA Global - Primia - Digital'], channel: 'DIGITAL', agents: ['Vinod'], outgoingDid: '8071439585' },
  { did: '9071127168', projects: ['SA Global - Verzure', 'SA Global - Verzure - Digital'], channel: 'DIGITAL', agents: ['Vinod'], outgoingDid: '8071439585' },
  { did: '9071130146', projects: ['Veda Vilasa'], channel: 'DIGITAL', agents: ['Chirag'], outgoingDid: '8071439584' },
  { did: '9071130169', projects: ['Quiet Estate'], channel: 'DIGITAL', agents: ['Santhosh'], outgoingDid: '8071439584' },
] satisfies Array<{
  did: string
  projects: string[]
  channel: IncomingCallChannel
  agents: string[]
  outgoingDid: string
}>

const ADDITIVE_DIDS = ['9071130146', '9071130169']
const APPROVED_ROUTING_UPDATE_DIDS = ['9071126875', '9071126947', '9071127154', '9071127168']
const newOnly = process.argv.includes('--new-only')
const approvedRoutingOnly = process.argv.includes('--approved-routing-only')
if (newOnly && approvedRoutingOnly) throw new Error('Choose only one MCUBE seed mode')
const routesToSeed = newOnly
  ? routes.filter(route => ADDITIVE_DIDS.includes(route.did))
  : approvedRoutingOnly
    ? routes.filter(route => APPROVED_ROUTING_UPDATE_DIDS.includes(route.did))
    : routes
const normalizeName = (value: string) => value.trim().replace(/\s+/g, ' ').toLowerCase()

async function main() {
  const projects = await prisma.project.findMany({ select: { id: true, name: true } })
  const users = await prisma.user.findMany({ where: { isActive: true }, select: { id: true, name: true } })
  const created: string[] = []
  const updated: string[] = []
  const missing: string[] = []

  if (!approvedRoutingOnly) {
    await prisma.user.updateMany({
      where: { email: 'santhosh@aaroviagroup.com' },
      data: { phone: '+919187980591' },
    })
  }

  if (approvedRoutingOnly) {
    const vinods = users.filter(candidate => normalizeName(candidate.name) === normalizeName('Vinod'))
    if (vinods.length !== 1) missing.push('Exactly one active user named Vinod')
    const mappings = await prisma.incomingCallDid.findMany({
      where: { did: { in: APPROVED_ROUTING_UPDATE_DIDS } },
      select: { id: true, did: true },
    })
    const mappingsByDid = new Map(mappings.map(mapping => [mapping.did, mapping]))
    const resolvedRoutes = routesToSeed.flatMap(route => {
      const mapping = mappingsByDid.get(route.did)
      const user = vinods.length === 1 ? vinods[0] : undefined
      if (!mapping) missing.push(`Existing DID mapping: ${route.did}`)
      if (!user) missing.push(`Active user: Vinod (DID ${route.did})`)
      return mapping && user ? [{ route, mapping, user }] : []
    })
    if (missing.length) throw new Error(`Approved routing update could not be validated: ${missing.join('; ')}`)

    await prisma.$transaction(async transaction => {
      for (const { mapping, user } of resolvedRoutes) {
        await transaction.incomingCallDidAgent.deleteMany({
          where: { incomingCallDidId: mapping.id },
        })
        await transaction.incomingCallDidAgent.createMany({
          data: [{
            incomingCallDidId: mapping.id,
            userId: user.id,
            position: 0,
          }],
        })
      }
    })
    updated.push(...APPROVED_ROUTING_UPDATE_DIDS)
    console.info('[Voice] approved MCUBE agent assignments updated', { updated })
    return
  }

  for (const route of routesToSeed) {
    const project = route.projects
      .map(name => projects.find(candidate => normalizeName(candidate.name) === normalizeName(name)))
      .find(Boolean)
    const assignedUsers = route.agents.map(name => ({
      requestedName: name,
      user: users.find(candidate => normalizeName(candidate.name) === normalizeName(name)),
    }))
    if (!project) missing.push(`Project: ${route.projects.join(' or ')} (DID ${route.did})`)
    for (const entry of assignedUsers) {
      if (!entry.user) missing.push(`Active user: ${entry.requestedName} (DID ${route.did})`)
    }

    const existing = await prisma.incomingCallDid.findUnique({ where: { did: route.did }, select: { id: true } })
    if (newOnly && existing) {
      console.info('[Voice] additive MCUBE DID seed skipped existing mapping', { did: route.did })
      continue
    }

    if (newOnly) {
      if (!project) throw new Error(`Project was not found for additive MCUBE DID ${route.did}`)
      const resolvedAgents = assignedUsers.map(({ requestedName, user }) => {
        if (!user) throw new Error(`Active CRM user ${requestedName} was not found for additive MCUBE DID ${route.did}`)
        return user
      })
      const didMapping = await prisma.$transaction(async transaction => {
        const createdMapping = await transaction.incomingCallDid.create({
          data: {
            did: route.did,
            projectId: project.id,
            channel: route.channel,
            outgoingDid: route.outgoingDid,
            isActive: true,
          },
        })

        await transaction.incomingCallDidAgent.createMany({
          data: resolvedAgents.map((user, position) => ({
            incomingCallDidId: createdMapping.id,
            userId: user.id,
            position,
          })),
        })
        return createdMapping
      })
      created.push(didMapping.did)
      continue
    }

    const didMapping = await prisma.incomingCallDid.upsert({
      where: { did: route.did },
      update: {
        ...(project ? { projectId: project.id } : {}),
        channel: route.channel,
        outgoingDid: route.outgoingDid,
        isActive: true,
      },
      create: {
        did: route.did,
        projectId: project?.id,
        channel: route.channel,
        outgoingDid: route.outgoingDid,
        isActive: true,
      },
    })

    for (const [position, entry] of assignedUsers.entries()) {
      if (!entry.user) continue
      await prisma.incomingCallDidAgent.upsert({
        where: { incomingCallDidId_userId: { incomingCallDidId: didMapping.id, userId: entry.user.id } },
        update: { position },
        create: { incomingCallDidId: didMapping.id, userId: entry.user.id, position },
      })
    }

    const result = existing ? updated : created
    result.push(route.did)
  }

  console.info('[Voice] MCUBE DID seed complete', { created, updated, missing })
}

main()
  .catch(error => {
    console.error('[Voice] MCUBE DID seed failed', error)
    process.exitCode = 1
  })
  .finally(async () => prisma.$disconnect())
