import type { SessionUser } from './types'

/** Pages that can be given to a user with custom access. Insights, Settings and every admin action stay admin-only. */
export const PAGES = ['dashboard', 'sale', 'patients', 'invoices', 'receipts', 'inventory', 'appointments'] as const
export type Page = (typeof PAGES)[number]

/**
 * What a user with custom access may call: the channel is allowed when they have ONE of these pages ('*' = always).
 * Every 'user' channel must be listed; a channel that is missing here is refused (a test checks the list).
 */
export const CHANNEL_PAGES: Record<string, Page[] | '*'> = {
  'auth:changePassword': '*',
  'auth:printRecovery': '*',
  'auth:helloEnable': '*',
  'auth:helloDisable': '*',
  'settings:get': '*',
  'email:pending': '*',
  'sync:status': '*',
  'sync:now': '*',
  'sync:newer': '*',
  'users:names': ['sale'],
  'invoices:areas': ['sale'],
  'patients:search': ['patients', 'sale', 'appointments'],
  'patients:get': ['patients', 'sale', 'appointments'],
  'patients:profile': ['patients', 'sale'],
  'patients:nextFileNo': ['patients', 'sale'],
  'patients:create': ['patients', 'sale'],
  'patients:update': ['patients'],
  'photos:get': ['patients'],
  'photos:add': ['patients'],
  'products:list': ['inventory', 'sale'],
  'products:byBarcode': ['inventory', 'sale'],
  'products:batches': ['inventory'],
  'products:movements': ['inventory'],
  'services:list': ['inventory', 'sale'],
  'branches:list': ['inventory', 'sale'],
  'notices:list': ['inventory', 'sale'],
  'notices:markRead': ['inventory', 'sale'],
  'invoices:create': ['sale'],
  'invoices:get': ['invoices'],
  'invoices:list': ['invoices'],
  'invoices:addPayment': ['invoices'],
  'receipts:generate': ['invoices', 'receipts'],
  // Someone who only makes sales reaches the receipts of their own sales (checked in receiptRow).
  'receipts:open': ['receipts', 'invoices', 'sale'],
  'receipts:html': ['receipts', 'invoices', 'sale'],
  'receipts:email': ['receipts', 'invoices', 'sale'],
  'receipts:print': ['receipts', 'invoices', 'sale'],
  'receipts:whatsapp': ['receipts', 'invoices', 'sale'],
  'receipts:list': ['receipts'],
  'app:whatsapp': ['patients', 'appointments', 'dashboard'],
  'appointments:list': ['appointments', 'dashboard'],
  'appointments:save': ['appointments'],
  'appointments:delete': ['appointments'],
  'reports:dashboard': ['dashboard']
}

/**
 * The developer role is stored as staff whose access is exactly ["dev"] (no database change). An older app version reads
 * that as "custom access with no pages", so it shows them no clinic data either.
 */
export const DEV_ACCESS = '["dev"]'
export const isDevAccess = (role: string, stored: string | null | undefined): boolean => role === 'staff' && stored === DEV_ACCESS
/** What the developer may call (besides the '*' channels: own password, settings, sync state). */
export const DEV_CHANNELS = ['dev:health', 'dev:logins', 'dev:errors']
export const LOGIN_ACTIONS = ['login', 'logout', 'login_failed']

/** users.stock: what staff may do with stock, two switches added together. */
export const STOCK_ADD = 1
export const STOCK_REMOVE = 2
/**
 * Changing stock: admins, and staff for whom it was turned on. New products, prices and branches stay admin-only.
 * Moving boxes takes from one branch and adds to another, so it needs both. Opening a box or correcting an amount needs
 * one of them; a correction is then checked by its direction (adjustBatch).
 */
export const STOCK_CHANNELS: Record<string, 'add' | 'remove' | 'both' | 'any'> = {
  'products:receive': 'add',
  'products:discard': 'remove',
  'products:moveBoxes': 'both',
  'products:openBox': 'any',
  'products:adjust': 'any'
}

/** May this user use the page? Admins and normal staff: yes. Custom access: only the chosen pages. Developer: none. */
export function can(u: Pick<SessionUser, 'role' | 'access' | 'dev'> | null | undefined, page: Page): boolean {
  if (!u || u.dev) return false
  return u.role === 'admin' || !u.access || u.access.includes(page)
}

/** May this user change stock this way? Staff also need the Inventory page. */
export function canStock(u: Pick<SessionUser, 'role' | 'access' | 'dev' | 'stock'> | null | undefined, what: 'add' | 'remove' | 'both' | 'any'): boolean {
  if (!u || u.dev) return false
  if (u.role === 'admin') return true
  if (!can(u, 'inventory')) return false
  const add = !!((u.stock ?? 0) & STOCK_ADD)
  const remove = !!((u.stock ?? 0) & STOCK_REMOVE)
  return what === 'add' ? add : what === 'remove' ? remove : what === 'both' ? add && remove : add || remove
}

export function canCall(u: Pick<SessionUser, 'role' | 'access' | 'dev' | 'stock'>, channel: string): boolean {
  if (Object.prototype.hasOwnProperty.call(STOCK_CHANNELS, channel)) return canStock(u, STOCK_CHANNELS[channel])
  if (u.dev) return DEV_CHANNELS.includes(channel) || (Object.prototype.hasOwnProperty.call(CHANNEL_PAGES, channel) && CHANNEL_PAGES[channel] === '*')
  if (DEV_CHANNELS.includes(channel)) return false
  if (u.role === 'admin' || !u.access) return true
  const need = Object.prototype.hasOwnProperty.call(CHANNEL_PAGES, channel) ? CHANNEL_PAGES[channel] : undefined
  return need === '*' || !!need?.some((p) => u.access!.includes(p))
}
