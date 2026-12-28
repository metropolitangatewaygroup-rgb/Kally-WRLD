import { makeHandler, compile, type Route } from '@/lib/server/router'
import { routes as auth } from '@/lib/server/routes/auth'
import { routes as releases } from '@/lib/server/routes/releases'
import { routes as billing } from '@/lib/server/routes/billing'
import { routes as royalties } from '@/lib/server/routes/royalties'
import { routes as staff } from '@/lib/server/routes/staff'
import { routes as admin } from '@/lib/server/routes/admin'
import { routes as integrations } from '@/lib/server/routes/integrations'
import { routes as misc } from '@/lib/server/routes/misc'
import { routes as marketing } from '@/lib/server/routes/marketing'
import { routes as contracts } from '@/lib/server/routes/contracts'
import { routes as referrals } from '@/lib/server/routes/referrals'
import { routes as assistant } from '@/lib/server/routes/assistant'
import { routes as kc } from '@/lib/server/routes/kc'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 30

const all: Route[] = [...auth, ...releases, ...billing, ...royalties, ...staff, ...admin, ...integrations, ...misc, ...marketing, ...contracts, ...referrals, ...assistant, ...kc]
const handle = makeHandler(compile(all))
export { handle as GET, handle as POST, handle as PUT, handle as PATCH, handle as DELETE }
