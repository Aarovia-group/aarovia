export interface IncomingCallRoute {
  incomingNumber: string
  agentPhone: string
  agentName: string
}

export interface OutgoingDidRoute {
  agentName: string
  outgoingDid: string
  projectName?: string
}

export const DEFAULT_MCUBE_EXECUTIVE_NUMBERS: Record<string, string> = {
  amar: '9448825051',
  chirag: '9187980599',
  kalyani: '9187980596',
  mahesh: '9187980592',
  maruthi: '9187980598',
  nithin: '9187980593',
  'n santhosh': '9187980591',
  santhosh: '9187980597',
  vinod: '9187980594',
  ravi: '9342393549',
  admin: '9342393549',
}

export const DEFAULT_INCOMING_CALL_ROUTES: IncomingCallRoute[] = [
  { incomingNumber: '9071126875', agentPhone: '9187980594', agentName: 'vinod' },
  { incomingNumber: '9071126947', agentPhone: '9187980594', agentName: 'vinod' },
  { incomingNumber: '9071127087', agentPhone: '9187980599', agentName: 'chirag' },
  { incomingNumber: '9071127140', agentPhone: '9187980599', agentName: 'chirag' },
  { incomingNumber: '9071127154', agentPhone: '9187980594', agentName: 'vinod' },
  { incomingNumber: '9071127168', agentPhone: '9187980594', agentName: 'vinod' },
]

export const DEFAULT_OUTGOING_DID_ROUTES: OutgoingDidRoute[] = [
  { agentName: 'Nithin', outgoingDid: '8071439257' },
  { agentName: 'Maruthi', outgoingDid: '8071439257' },
  { agentName: 'Kalyani', outgoingDid: '8071439257' },
  { agentName: 'Mahesh', outgoingDid: '8071439257' },
  { agentName: 'Nithin', outgoingDid: '8071439583' },
  { agentName: 'Maruthi', outgoingDid: '8071439583' },
  { agentName: 'Kalyani', outgoingDid: '8071439583' },
  { agentName: 'Mahesh', outgoingDid: '8071439583' },
  { agentName: 'Chirag', outgoingDid: '8071439584' },
  { agentName: 'Amar', outgoingDid: '8071439584' },
  { agentName: 'Santhosh', outgoingDid: '8071439584', projectName: 'Lake Estate' },
  { agentName: 'N Santhosh', outgoingDid: '9071130169', projectName: 'Quiet Estate' },
  { agentName: 'Amar', outgoingDid: '8071439585', projectName: 'SA Global' },
  { agentName: 'Vinod', outgoingDid: '8071439585' },
  { agentName: 'Admin', outgoingDid: '8071439585' },
]

const normalizeAgentName = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g, '')

export const getMcubeExecutiveNumber = (agentName?: string | null, fallback?: string) => {
  const normalizedName = normalizeAgentName(agentName || '')
  const executive = Object.entries(DEFAULT_MCUBE_EXECUTIVE_NUMBERS)
    .find(([name]) => {
      const normalizedExecutiveName = normalizeAgentName(name)
      return normalizedName === normalizedExecutiveName || normalizedName.startsWith(normalizedExecutiveName)
    })
  return executive?.[1] ?? fallback
}

const canonicalizeOutgoingDidRoutes = (routes: OutgoingDidRoute[]) => {
  const fixedAgentNames = new Set([
    ...DEFAULT_OUTGOING_DID_ROUTES.map(route => normalizeAgentName(route.agentName)),
    'superadmin',
    'administrator',
  ])
  const additionalRoutes = routes.filter(route => !fixedAgentNames.has(normalizeAgentName(route.agentName)))
  return [...DEFAULT_OUTGOING_DID_ROUTES, ...additionalRoutes]
}

export const normalizeRoutingPhone = (value: unknown) => {
  const digits = String(value || '').replace(/\D/g, '')
  return digits.length >= 10 ? digits.slice(-10) : ''
}

export const validateIncomingCallRoutes = (value: unknown): IncomingCallRoute[] => {
  if (!Array.isArray(value)) throw new Error('Incoming call routes must be an array')

  const seenNumbers = new Set<string>()
  return value.map((route, index) => {
    if (!route || typeof route !== 'object') {
      throw new Error(`Incoming route ${index + 1} must be an object`)
    }

    const incomingNumber = normalizeRoutingPhone(route.incomingNumber)
    const agentPhone = normalizeRoutingPhone(route.agentPhone)
    const agentName = typeof route.agentName === 'string' ? route.agentName.trim() : ''

    if (!incomingNumber || !agentPhone || !agentName) {
      throw new Error(`Incoming route ${index + 1} requires a valid phone number and agent name`)
    }
    if (seenNumbers.has(incomingNumber)) {
      throw new Error(`Incoming number ${incomingNumber} is configured more than once`)
    }

    seenNumbers.add(incomingNumber)
    return { incomingNumber, agentPhone, agentName }
  })
}

export const parseIncomingCallRoutes = (value?: string | null): IncomingCallRoute[] => {
  if (!value) return DEFAULT_INCOMING_CALL_ROUTES

  try {
    return validateIncomingCallRoutes(JSON.parse(value))
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Invalid incoming call routing settings'
    throw new Error(`Unable to read incoming call routing settings: ${message}`)
  }
}

export const findIncomingCallRoute = (routes: IncomingCallRoute[], numbers: unknown[]) => {
  const incomingNumbers = new Set(numbers.map(normalizeRoutingPhone).filter(Boolean))
  return routes.find(route => incomingNumbers.has(route.incomingNumber))
}

export const findIncomingCallerNumber = (
  payload: Record<string, unknown>,
  excludedNumbers: unknown[] = [],
) => {
  const callerFields = [
    'callfrom', 'call_from', 'call_from_number', 'caller', 'callerid', 'caller_id',
    'caller_no', 'caller_number', 'callerNumber', 'caller_phone', 'callerphone',
    'callernumber', 'callernum', 'from', 'from_number', 'fromnumber', 'ani', 'cli',
    'custnumber', 'cust_number', 'customer_number', 'customerNumber', 'customer_phone',
    'customerPhone', 'customer_mobile', 'customerMobile', 'mobile', 'mobile_no',
    'mobilenumber', 'mobileNumber', 'phone', 'src', 'source_number', 'callto', 'call_to',
  ]
  const excluded = new Set(excludedNumbers.map(normalizeRoutingPhone).filter(Boolean))
  const records = [payload, ...['call', 'data', 'details', 'call_data', 'call_details', 'callData']
    .map(key => payload[key])
    .filter((value): value is Record<string, unknown> => Boolean(value) && typeof value === 'object' && !Array.isArray(value))]

  for (const record of records) {
    for (const field of callerFields) {
      const candidate = normalizeRoutingPhone(record[field])
      if (candidate && !excluded.has(candidate)) return candidate
    }
  }

  for (const record of records) {
    const callId = String(record.callid || record.call_id || '').replace(/\D/g, '')
    const match = callId.match(/^(\d{10})(\d{10})$/)
    if (!match || Number(match[2]) < 1_000_000_000) continue
    const candidate = normalizeRoutingPhone(match[1])
    if (candidate && !excluded.has(candidate)) return candidate
  }

  return undefined
}

export const validateOutgoingDidRoutes = (value: unknown): OutgoingDidRoute[] => {
  if (!Array.isArray(value)) throw new Error('Outgoing DID routes must be an array')

  const seenRoutes = new Set<string>()
  const routes = value.map((route, index) => {
    if (!route || typeof route !== 'object') throw new Error(`Outgoing DID route ${index + 1} must be an object`)
    const agentName = typeof route.agentName === 'string' ? route.agentName.trim() : ''
    const outgoingDid = normalizeRoutingPhone(route.outgoingDid)
    const projectName = typeof route.projectName === 'string' ? route.projectName.trim() : ''
    const normalizedAgent = normalizeAgentName(agentName)
    if (!agentName || !outgoingDid) throw new Error(`Outgoing DID route ${index + 1} requires an agent name and valid DID`)
    const routeKey = `${normalizedAgent}:${outgoingDid}:${normalizeAgentName(projectName)}`
    if (seenRoutes.has(routeKey)) throw new Error(`Outgoing DID ${outgoingDid} for ${agentName} is configured more than once`)
    seenRoutes.add(routeKey)
    return { agentName, outgoingDid, ...(projectName ? { projectName } : {}) }
  })
  return canonicalizeOutgoingDidRoutes(routes)
}

export const parseOutgoingDidRoutes = (value?: string | null): OutgoingDidRoute[] => {
  if (!value) return DEFAULT_OUTGOING_DID_ROUTES
  try {
    return validateOutgoingDidRoutes(JSON.parse(value))
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Invalid outgoing DID settings'
    throw new Error(`Unable to read outgoing DID settings: ${message}`)
  }
}

export const getOutgoingDidsForAgent = (
  routes: OutgoingDidRoute[],
  agentName?: string | null,
  role?: string | null,
  projectName?: string | null,
) => {
  if (agentName?.trim()) {
    const normalizedName = normalizeAgentName(agentName)
    const canonicalNames = new Set(['mahesh', 'maruthi', 'kalyani', 'nithin', 'chirag', 'amar', 'vinod', 'admin'])
    const canonicalName = [...canonicalNames].find(name => normalizedName === name || normalizedName.startsWith(name))
    const agentRoutes = routes.filter(route => {
      const routeName = normalizeAgentName(route.agentName)
      return canonicalName ? routeName === canonicalName : routeName === normalizedName
    })
    const normalizedProject = normalizeAgentName(projectName || '')
    const projectRoutes = normalizedProject
      ? agentRoutes.filter(route => route.projectName && normalizedProject.includes(normalizeAgentName(route.projectName)))
      : []
    const matches = projectRoutes.length
      ? projectRoutes
      : agentRoutes.filter(route => !route.projectName)
    const dids = [...new Set(matches.map(route => route.outgoingDid))]
    if (dids.length) return dids
  }

  if (role === 'ADMIN' || role === 'SUPER_ADMIN') return ['8071439585']
  return undefined
}

export const findOutgoingDidForAgent = (
  routes: OutgoingDidRoute[],
  agentName?: string | null,
  role?: string | null,
  callIndex = 0,
  projectName?: string | null,
) => {
  const dids = getOutgoingDidsForAgent(routes, agentName, role, projectName)
  if (!dids?.length) return undefined
  const safeIndex = Number.isSafeInteger(callIndex) && callIndex >= 0 ? callIndex : 0
  return dids[safeIndex % dids.length]
}
