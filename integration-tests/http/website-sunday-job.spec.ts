import { medusaIntegrationTestRunner } from "@medusajs/test-utils"
import { Modules } from "@medusajs/framework/utils"
import { createProductCategoriesWorkflow } from "@medusajs/medusa/core-flows"
import { websiteSundayDeps } from "../../src/jobs/website-sunday-window"
import { WEBSITE_SUNDAY_EXCLUDED_PRODUCT_IDS, ensureWebsiteSunday } from "../../src/lib/website-sunday"

jest.setTimeout(240 * 1000)

// The weekly job against the real promotion module: first run creates,
// a second run sees no change (no false "drift"), Monday moves the window,
// and the off switch sets the promotion inactive.
medusaIntegrationTestRunner({
  inApp: true,
  env: {},
  testSuite: ({ getContainer }) => {
    describe("website-sunday-window job", () => {
      it("creates, stays put, moves on Monday, and switches off", async () => {
        const container = getContainer()
        const { result: [toys] } = await createProductCategoriesWorkflow(container).run({
          input: { product_categories: [{ name: "Toys", handle: "toys", is_active: true }] },
        })
        const deps = websiteSundayDeps(container)
        const env = { WEBSITE_SUNDAY_FROM: "2026-12-20" }
        const monday14 = Date.parse("2026-12-14T10:00:00Z")

        expect(await ensureWebsiteSunday(deps, env, monday14)).toEqual({
          status: "ok",
          sunday: "2026-12-20",
          changed: ["campaign created", "promotion created"],
        })
        expect(await ensureWebsiteSunday(deps, env, monday14)).toEqual({
          status: "ok",
          sunday: "2026-12-20",
          changed: [],
        })

        const promotions = container.resolve(Modules.PROMOTION)
        const [promo] = await promotions.listPromotions(
          { code: "WEBSITE-SUNDAY" },
          { relations: ["campaign", "rules", "rules.values", "application_method", "application_method.target_rules", "application_method.target_rules.values"] },
        )
        expect(promo.is_automatic).toBe(true)
        expect(promo.status).toBe("active")
        expect(new Date(promo.campaign!.starts_at!).toISOString()).toBe("2026-12-19T20:00:00.000Z")
        expect(new Date(promo.campaign!.ends_at!).toISOString()).toBe("2026-12-20T19:59:59.000Z")
        expect(promo.rules!.map((r) => [r.attribute, r.operator, r.values!.map((v) => v.value)])).toEqual([
          ["metadata.cart_type", "eq", ["instock"]],
        ])
        const am = promo.application_method!
        expect([am.type, am.target_type, am.allocation, Number(am.value)]).toEqual(["percentage", "items", "across", 10])
        // Rule and value order are not kept by the database: compare sorted.
        const targetRules = am.target_rules!
          .map((r) => [r.attribute, r.operator, r.values!.map((v) => v.value).sort()])
          .sort((a, b) => String(a[0]).localeCompare(String(b[0])))
        expect(targetRules).toEqual([
          ["items.product.categories.id", "ne", [toys.id]],
          ["items.product.id", "ne", [...WEBSITE_SUNDAY_EXCLUDED_PRODUCT_IDS].sort()],
        ])

        const monday21 = Date.parse("2026-12-21T06:00:00Z")
        expect(await ensureWebsiteSunday(deps, env, monday21)).toEqual({
          status: "ok",
          sunday: "2026-12-27",
          changed: ["window moved"],
        })

        expect(await ensureWebsiteSunday(deps, { WEBSITE_SUNDAY_FROM: "" }, monday21)).toEqual({ status: "off" })
        const [off] = await promotions.listPromotions({ code: "WEBSITE-SUNDAY" })
        expect(off.status).toBe("inactive")
        expect(await ensureWebsiteSunday(deps, env, monday21)).toEqual({
          status: "ok",
          sunday: "2026-12-27",
          changed: ["promotion activated"],
        })
      })
    })
  },
})
