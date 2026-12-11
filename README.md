# Momora Marketing Website

Marketing website for Momora - the app that helps families capture and preserve precious memories.

## Markdown to HTML Workflow

This project includes a simple build system that converts Markdown files to HTML pages with your site's styling.

### Setup

1. Install dependencies:
```bash
npm install
```

### How to Use

1. **Write content in Markdown**: Create `.md` files in the `content/` folder

2. **Add frontmatter** at the top of each markdown file:
```markdown
---
title: Your Page Title
description: Your page description for SEO
slug: custom-url-path (optional)
---

# Your Content Here

Write your content in markdown...
```

**Custom URLs:** Add a `slug` field to use custom URL paths. For example:
- `slug: privacy-policy` creates `/privacy-policy/` instead of `/privacy.html`
- `slug: about-us` creates `/about-us/` instead of `/about.html`
- Without a `slug` field, pages default to `filename.html`

3. **Build HTML files**:
```bash
npm run build
```

This will generate HTML files in the `dist/` directory (e.g., `content/privacy.md` → `dist/privacy.html`)

4. **Watch for changes** (auto-rebuild on file changes):
```bash
npm run build:watch
```

5. **After adding or changing images in a blog post**, record their sizes so the build can set `width`/`height` on each `<img>` (the build warns about any it's missing):
```bash
npm run image-sizes
```

### Examples

Check out the example files in the `content/` folder:
- `privacy.md` - Privacy policy example
- `terms.md` - Terms of service example
- `blog-example.md` - Blog post example

### File Structure

```
momora-marketing/
├── src/                  # Source files
│   ├── css/             # Stylesheets (styles.css, faq-styles.css)
│   ├── js/              # JavaScript files (script.js, faq-script.js)
│   ├── templates/       # HTML template (page-template.html)
│   └── pages/           # Static HTML pages (index.html, faq.html)
├── content/             # Your markdown files go here
│   ├── privacy.md
│   ├── terms.md
│   └── blog-post.md
├── assets/              # Images and other assets
├── dist/                # Build output (deployment-ready)
├── build.js             # Build script
└── package.json
```

### Customizing the Template

Edit `src/templates/page-template.html` to change:
- Header navigation
- Footer content
- Page layout
- Additional styles

### Markdown Syntax Support

The build system supports:
- Headings (`# H1`, `## H2`, etc.)
- **Bold** and *italic* text
- Links `[text](url)`
- Lists (ordered and unordered)
- Blockquotes
- Code blocks
- Tables
- Images
- And more!

### Deployment

The live site (usemomora.com) is served by **Cloudflare Pages**, project
`momora-marketing`, which builds from git:

- Merging to `main` deploys production. Every other pushed branch gets a
  preview at `<hash>.momora-marketing-2.pages.dev` (the PR shows it as a check).
- Cloudflare runs `npm run build` with `MOMORA_SUPABASE_URL` and
  `MOMORA_SUPABASE_ANON_KEY` set in the project's production environment.
  These power the friends pass and gift pages. Preview builds don't have
  them, so those pages show a retry error there; that's expected.
- `_redirects` and `_headers` are Cloudflare Pages config.
- `worker/` is a separate Cloudflare Worker (app.usemomora.com), deployed
  with wrangler from that folder.

There is no manual deploy step. Don't publish `dist/` anywhere else.

## Repository

GitHub: https://github.com/eduardoyi/momora-marketing

## Contact

For questions or support: hello@usemomora.com

