import fs from "node:fs"
import path from "node:path"

// Rahvi, 5 Dec 2026: "edit" is never a fashion word in Doll Up copy (stories, site, app, admin names).
const ROOT = path.resolve(__dirname, "../../../story-templates")
const slugs = fs
  .readdirSync(ROOT, { withFileTypes: true })
  .filter((e) => e.isDirectory() && !e.name.startsWith("_"))
  .map((e) => e.name)
const visibleText = (html: string) =>
  html
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<[^>]+>/g, " ")

describe("story words", () => {
  it.each(slugs)("%s: no 'edit' in the story text or its admin name", (slug) => {
    expect(visibleText(fs.readFileSync(path.join(ROOT, slug, "index.html"), "utf8"))).not.toMatch(/\bedit\b/i)
    const meta = JSON.parse(fs.readFileSync(path.join(ROOT, slug, "meta.json"), "utf8")) as { name?: string }
    expect(meta.name ?? "").not.toMatch(/\bedit\b/i)
  })
})
