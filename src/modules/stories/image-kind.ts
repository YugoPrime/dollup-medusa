export type ImageKind =
  | "front"
  | "back"
  | "real"
  | "detail"
  | "size_chart"
  | "cutout"
  | "other"

// Accepts both the legacy short form (`-b`, `-r`, `-1`, `-s`) and the current
// long form (`-back`, `-real`, `-detail`, `-sizechart`, `-size-chart`). All
// production uploads use the long form; short form remains supported so older
// products that haven't been re-uploaded still classify correctly.
const ROLE_SUFFIX: Record<string, Exclude<ImageKind, "other">> = {
  // Short form (legacy)
  b: "back",
  r: "real",
  "1": "detail",
  s: "size_chart",
  cutout: "cutout",
  // Long form (current convention)
  front: "front",
  back: "back",
  real: "real",
  detail: "detail",
  sizechart: "size_chart",
}

// When the last 2 tokens joined match one of these, classify accordingly.
// Catches multi-word suffixes like `-size-chart` that the split-by-dash would
// otherwise see as just "chart".
const ROLE_SUFFIX_2TOKEN: Record<string, Exclude<ImageKind, "other">> = {
  "size-chart": "size_chart",
}

const SUPPORTED_EXT = /\.(jpe?g|png|webp|avif)$/i

/**
 * Pure function. Maps an R2/Medusa product image URL to a role by the boutique's
 * filename convention. Both naming styles are supported:
 *
 *   Legacy short form (older uploads):
 *     {Ref}.jpg          → front
 *     *-b.jpg            → back
 *     *-r.jpg            → real / on-model
 *     *-1.jpg            → detail / closeup
 *     *-s.jpg            → size chart
 *     *-cutout.png       → cutout
 *
 *   Current long form (all new uploads from 2026 onwards):
 *     *-front.jpg        → front
 *     *-back.jpg         → back
 *     *-real.jpg         → real / on-model
 *     *-detail.jpg       → detail / closeup
 *     *-sizechart.jpg    → size chart
 *     *-size-chart.jpg   → size chart (multi-word)
 *     *-cutout.png       → cutout
 *
 *   Anything else        → other
 *
 * The picker uses this to keep real/detail/size_chart out of product story
 * templates. Inputs without a recognized image extension classify as "other"
 * — they shouldn't be in the snapshot in the first place, but we don't want
 * to crash on them.
 */
export function classifyImageKind(url: string): ImageKind {
  if (!url) return "other"

  // Strip query/fragment so "...-r.jpg?v=2" still classifies as real
  const clean = url.split("?")[0].split("#")[0]

  if (!SUPPORTED_EXT.test(clean)) return "other"

  // Pull the filename without extension, then split on "-"
  const basename = clean.substring(clean.lastIndexOf("/") + 1)
  const noExt = basename.replace(SUPPORTED_EXT, "")
  const tokens = noExt.split("-")

  if (tokens.length < 2) return "front"

  // Two-token suffix check first (e.g. `-size-chart`) so it wins over the
  // single-token match on just "chart".
  if (tokens.length >= 3) {
    const last2 = `${tokens[tokens.length - 2]}-${tokens[tokens.length - 1]}`.toLowerCase()
    const role2 = ROLE_SUFFIX_2TOKEN[last2]
    if (role2) return role2
  }

  const last = tokens[tokens.length - 1].toLowerCase()
  const role = ROLE_SUFFIX[last]
  if (role) return role
  // Pure-digit trailing tokens (e.g. "-2", "-3") are almost certainly
  // off-convention detail/numbered shots — keep them out of product templates.
  if (/^\d+$/.test(last)) return "other"
  return "front"
}

// Medusa's file upload appends `-<26-character code>` (a ULID, Crockford
// base32: no I, L, O or U) to every file name, so `IS2494-red-b.jpg` is stored
// as `IS2494-red-b-01M8CWZ9KTB4NZDPXJS4BWTHFH.jpg`. classifyImageKind reads that
// code as the role and calls every such photo a front. Three pickers strip
// the code first: the Christmas dress looks (spec
// 2026-12-02-xmas-fullscreen-rotation), and since 2026-12-30 the beach family
// and the 3-colour rail (spec 2026-12-30-story-looks-beach-colour: Rahvi asked
// for the back photo in both). Every other caller still classifies the raw
// name, on purpose: reading the new batch's back photos everywhere would also
// put lingerie backs into the other story designs, which is Rahvi's call.
const UPLOAD_CODE = /^[0-9A-HJKMNP-TV-Z]{26}$/i

/**
 * Pure function. The URL with Medusa's upload code removed from the end of the
 * file name; the path, extension, query and fragment are kept. Any other URL
 * comes back unchanged.
 */
export function stripUploadCode(url: string): string {
  const cut = url.search(/[?#]/)
  const base = cut === -1 ? url : url.slice(0, cut)
  const rest = cut === -1 ? "" : url.slice(cut)
  const slash = base.lastIndexOf("/")
  const name = base.slice(slash + 1)
  const dot = name.lastIndexOf(".")
  if (dot <= 0) return url
  const stem = name.slice(0, dot)
  const dash = stem.lastIndexOf("-")
  if (dash <= 0 || !UPLOAD_CODE.test(stem.slice(dash + 1))) return url
  return `${base.slice(0, slash + 1)}${stem.slice(0, dash)}${name.slice(dot)}${rest}`
}

function fileToken(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9._-]/g, "_").replace(/_{2,}/g, "_")
}

/**
 * Pure function. True when the URL's file name carries the colour as a
 * hyphen-delimited segment. Case-insensitive. An empty colour is false, so
 * the caller can fall back to the full list.
 *
 * Two-word colours: the sourcing uploader (lib/sourcing/r2-upload.ts) turns
 * every character outside [a-z0-9._-] into "_", so "Light Brown" is stored as
 * "is2478-light_brown.jpg". Colour and file name are normalised the same way
 * (a file that kept its space, URL-encoded, too) and the colour must be a
 * whole segment, so "Red" never claims "rose_red".
 *
 * product-source uses it to give each colour its own photos; a colour whose
 * name is in no file name gets the whole product list instead. The 3-colour
 * rail asks the same question to tell those two kinds of row apart.
 */
export function imageBelongsToColor(url: string, color: string): boolean {
  if (!color) return false
  const filename = url.split("?")[0].split("#")[0].split("/").pop() ?? ""
  const noExt = filename.replace(/\.[a-z0-9]+$/i, "")
  let decoded = noExt
  try {
    decoded = decodeURIComponent(noExt)
  } catch {
    // a stray "%" in a file name: match it as written
  }
  return `-${fileToken(decoded)}-`.includes(`-${fileToken(color)}-`)
}
