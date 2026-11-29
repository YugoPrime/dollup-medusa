import { Hr, Link, Text } from "@react-email/components"
import * as React from "react"

import { BRAND } from "./_layout"

// Doll Up premium look for the review emails: blush / champagne, thin gold
// lines, serif headings, a black button. Shared by both review templates.
export const GOLD = "#C9A96E"
export const CHAMPAGNE = "#FBF3E6"

export function GoldLine() {
  return <Hr style={{ borderColor: GOLD, borderWidth: "1px 0 0 0", margin: "20px 0" }} />
}

export function Eyebrow({ children }: { children: React.ReactNode }) {
  return (
    <Text
      style={{
        color: GOLD,
        fontSize: "11px",
        fontWeight: 700,
        letterSpacing: "0.22em",
        margin: "0 0 10px 0",
        textTransform: "uppercase",
      }}
    >
      {children}
    </Text>
  )
}

export function BlackButton({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <table
      align="center"
      cellPadding={0}
      cellSpacing={0}
      role="presentation"
      style={{ borderCollapse: "collapse", margin: "0 auto" }}
    >
      <tbody>
        <tr>
          <td>
            <Link
              href={href}
              style={{
                backgroundColor: "#111111",
                borderRadius: "2px",
                color: "#ffffff",
                display: "inline-block",
                fontSize: "13px",
                fontWeight: 600,
                letterSpacing: "0.12em",
                padding: "14px 30px",
                textDecoration: "none",
                textTransform: "uppercase",
              }}
            >
              {children}
            </Link>
          </td>
        </tr>
      </tbody>
    </table>
  )
}

export function Callout({ children }: { children: React.ReactNode }) {
  return (
    <div
      style={{
        backgroundColor: CHAMPAGNE,
        border: `1px solid ${GOLD}`,
        padding: "16px 18px",
        margin: "4px 0 20px 0",
        color: BRAND.ink,
      }}
    >
      {children}
    </div>
  )
}
