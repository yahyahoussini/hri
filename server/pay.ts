// Taking a payment online goes through a payment company (in Morocco: CMI through a bank, or a company
// that resells it). Each one has its own page, its own way to call back and its own way to prove a call
// is really its own. The server only needs the four things below from it; one file per company.
//
// What ships here is the trial company ("sandbox"): a made-up payment page that moves no money. It is
// there to try the whole chain (the shop asks to pay, the page, the call back, the renewal, the new
// code) before a contract with a real company exists. Its page only opens from the seller's own
// addresses, and it must never be the one switched on for real clients.
import { hmacHex, sameText } from './db'

export interface PayStart {
  /** The request's id in the back office. */
  id: string
  amount: number
  currency: string
  /** What the client reads on the payment page. */
  label: string
  client: { ref: string; shop_name: string; owner_name: string | null; email: string | null; phone: string | null; lang: string }
  /** Where the payment page sends the client back. */
  returnUrl: string
  /** Where the payment company calls the server to say the money arrived. */
  hookUrl: string
}

export interface PayEvent {
  /** The request, by the back office's id or by the company's own reference. */
  id?: string
  ref?: string
  paid: boolean
  amount: number | null
  /** What the company gives to debit the same card again later (never a card number). */
  token?: string | null
}

export interface PayProvider {
  name: string
  /** Opens a payment at the company: answers its reference and the page where the client pays. */
  start(p: PayStart): Promise<{ ref: string; url: string }>
  /** Reads a call from the company. Must refuse (null) a call that does not prove it comes from it. */
  readHook(req: Request, raw: string): Promise<PayEvent | null>
  /** What the company expects as an answer to its call (plain "OK" when left out). */
  hookAnswer?(ok: boolean): Response
  /** Debits a card saved at an earlier payment, when the company and its contract allow it. */
  charge?(token: string, p: PayStart): Promise<{ ok: boolean; ref: string }>
}

export const SANDBOX = 'sandbox'

/**
 * Companies the seller may name in HRI_PAY before their connection exists. The server then starts, says so on the
 * supervision page, and every payment stays by hand.
 *
 * NAPS (naps.ma) is the seller's choice. It publishes no instructions for developers: its integration kit comes
 * with the merchant account, which is the seller's to open. With the kit in hand, the connection is one file
 * beside this one (pay_naps.ts) that gives the four things of PayProvider:
 *   start     opens a payment with the kit's call and answers NAPS's reference and the address of its payment page;
 *   readHook  reads NAPS's call back and REFUSES one that does not carry the signature the kit describes;
 *   hookAnswer what NAPS expects as an answer to its call;
 *   charge    debits a card kept at an earlier payment, if the contract with NAPS includes recurring payments.
 * The merchant number and the key that signs go in the server's settings file, next to HRI_PAY_SECRET, and
 * nowhere else. Nothing here guesses an address or a format of NAPS: a guessed one could lose a payment.
 */
export const PAY_WAITING: readonly string[] = ['naps']

/** The trial company. `secret` signs its calls, the way a real company's key does. */
export function sandboxPay(secret: string, publicUrl: string): PayProvider & { sign(id: string, amount: number): Promise<string> } {
  const sign = (id: string, amount: number) => hmacHex(secret, `${id}|${amount.toFixed(2)}`)
  return {
    name: SANDBOX,
    sign,
    async start(p) {
      return { ref: `SBX-${p.id.slice(0, 8)}`, url: `${publicUrl.replace(/\/+$/, '')}/pay/sandbox/${p.id}` }
    },
    async readHook(_req, raw) {
      let b: any
      try { b = JSON.parse(raw) } catch { return null }
      if (!b || typeof b.id !== 'string' || typeof b.amount !== 'number' || typeof b.sig !== 'string') return null
      if (!sameText(b.sig, await sign(b.id, b.amount))) return null
      return { id: b.id, ref: `SBX-${b.id.slice(0, 8)}`, paid: b.paid !== false, amount: b.amount, token: typeof b.token === 'string' ? b.token : null }
    },
    async charge(token, p) {
      return { ok: token.startsWith('sbx_ok'), ref: `SBX-A-${p.id.slice(0, 8)}` }
    },
  }
}
