import type { RapidoOrderPayload } from "./rapido-payload"

export type RapidoCreateResult = {
  orderNumber: string
  status: string
  trackingNumbers: string[]
  warnings: string[]
}

/**
 * What Rapido says about one order (`GET /orders/{orderNumber}`). Money is in
 * whole rupees since Rapido's 2 Nov 2026 relaunch. `externalOrderRef` is our
 * Medusa order id for orders sent from Prep, null for ones made by hand in
 * Rapido's dashboard.
 */
export type RapidoOrderState = {
  orderNumber: string
  status: string
  codAmount: number
  codStatus: string | null
  externalOrderRef: string | null
  trackingNumbers: string[]
}

const DEFAULT_BASE_URL =
  "https://wktlwrxxgnsirrkkkric.supabase.co/functions/v1/merchant-api"

export class RapidoClient {
  private apiKey: string
  private baseUrl: string

  constructor(opts?: { apiKey?: string; baseUrl?: string }) {
    this.apiKey = opts?.apiKey ?? process.env.RAPIDO_API_KEY ?? ""
    this.baseUrl = opts?.baseUrl ?? process.env.RAPIDO_BASE_URL ?? DEFAULT_BASE_URL
    if (!this.apiKey) throw new Error("RAPIDO_API_KEY is not set")
  }

  async createOrder(
    payload: RapidoOrderPayload,
    idempotencyKey: string,
  ): Promise<RapidoCreateResult> {
    const res = await fetch(`${this.baseUrl}/orders`, {
      method: "POST",
      headers: {
        "x-api-key": this.apiKey,
        "x-idempotency-key": idempotencyKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
    })

    let json: unknown
    try {
      json = await res.json()
    } catch {
      throw new Error(`Rapido returned non-JSON (HTTP ${res.status})`)
    }

    const body = json as {
      success?: boolean
      error?: string
      data?: {
        orderNumber?: string
        status?: string
        trackingNumbers?: string[]
        warnings?: string[]
      }
    }

    if (!res.ok || !body.success || !body.data) {
      throw new Error(body.error || `Rapido create failed (HTTP ${res.status})`)
    }

    return {
      orderNumber: body.data.orderNumber ?? "",
      status: body.data.status ?? "READY_FOR_PICKUP",
      trackingNumbers: body.data.trackingNumbers ?? [],
      warnings: body.data.warnings ?? [],
    }
  }

  async getOrder(orderNumber: string): Promise<RapidoOrderState> {
    const res = await fetch(
      `${this.baseUrl}/orders/${encodeURIComponent(orderNumber)}`,
      {
        method: "GET",
        headers: { "x-api-key": this.apiKey },
        // A hung call must not stall the sweep or the catch-up (one order at a time).
        signal: AbortSignal.timeout(15_000),
      },
    )

    if (res.status === 404) {
      throw new Error(`Rapido order ${orderNumber} not found`)
    }

    let json: unknown
    try {
      json = await res.json()
    } catch {
      throw new Error(`Rapido returned non-JSON (HTTP ${res.status})`)
    }

    const body = json as {
      success?: boolean
      error?: string
      data?: {
        orderNumber?: string
        status?: string
        codAmount?: number
        codStatus?: string | null
        externalOrderRef?: string | null
        trackingNumbers?: string[]
      }
    }

    if (!res.ok || !body.success || !body.data) {
      throw new Error(body.error || `Rapido read failed (HTTP ${res.status})`)
    }

    const d = body.data
    const cod = Number(d.codAmount ?? 0)
    return {
      orderNumber: d.orderNumber ?? orderNumber,
      status: d.status ?? "",
      codAmount: Number.isFinite(cod) ? cod : 0,
      codStatus: d.codStatus ?? null,
      externalOrderRef: d.externalOrderRef ?? null,
      trackingNumbers: Array.isArray(d.trackingNumbers) ? d.trackingNumbers : [],
    }
  }
}
