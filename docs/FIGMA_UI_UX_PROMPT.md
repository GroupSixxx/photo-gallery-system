# Photo Gallery System — Figma UI/UX Prompt & Design Spec

Use this file to generate your **editable Figma design, shared component library, and clickable prototype** for **SWEG5107 (P11: Photo Gallery System)** so it matches your actual running React app (`http://localhost:8080`).

> **Recommended fastest workflow:**
> 1. **Best fidelity (exact match to your live app):** Install the free Figma plugin **`html.to.design`** (by divriots) or **`Builder.io Visual Copilot`**, capture your running pages from `http://localhost:8080` as editable Figma layers, then group reusable elements into Figma Components + wire Prototype arrows.
> 2. **If using Figma Make / Figma AI:** Paste the prompt in **Section 1** below, and attach the screenshots listed in **Section 3** as visual references so the AI copies your exact layout and brand palette.
> 3. **Academic honesty reminder:** Mention in your SWEG5107 report's AI disclosure table if you used Figma AI / a capture plugin to help build or sync the Figma prototype, and keep all demo photos synthetic/public.

---

## 1. Ready-to-Paste Prompt for Figma Make / Figma AI

Copy everything inside the box below and paste it into Figma AI / Figma Make:

```text
Design a clean, responsive, desktop-first (1440×900) web application UI kit, high-fidelity screens, and clickable interactive prototype for a self-hosted "Photo Gallery System" (academic microservices project). Match our existing live app's warm, calm, editorial visual design system:

DESIGN SYSTEM & TOKENS
- Font: Inter (Regular 400, Medium 500, Semibold 600, Bold 700)
- Page Background: #FAFAF7 (warm off-white cream)
- Surface / Cards / Sidebar: #FFFFFF with border 1px solid #E9EDE8
- Brand Primary (Emerald Green): #238B62 (hover/active text: #176B4B, soft tint bg: #E3F3EA, subtle accent: #C9E8D7)
- Secondary Accent (Gallery Blue): #3979D5 (soft tint bg: #E6EFFB)
- Tertiary Accent (Gallery Yellow): #F5C94F (soft tint bg: #FFF5D6)
- Primary Text: #202820 (deep forest charcoal)
- Secondary / Muted Text: #536057 / #667269
- Borders / Dividers: #E0E6DF / #E9EDE8
- Error / Destructive (Muted Rose): #A44E55 (bg: #FAF1F0, border: #E8C7C4)
- Corner Radius: Cards 28px (or 16px for compact cards), Buttons & nav pills 16px, Inputs/Selects 12px, Badges & avatars pill (999px)
- Soft Shadow: 0 2px 5px rgba(32,40,32,0.03), 0 12px 30px rgba(32,40,32,0.05)

SHARED COMPONENT LIBRARY (build as reusable Figma Components with variants)
1. Buttons: Primary (#238B62), Outline, Ghost, Danger (#A44E55) — default/hover/disabled/loading
2. Inputs & Forms: Text input, Password input, Textarea, Select dropdown (rounded green chevron), Date picker, Form field with label + helper + inline error
3. Navigation: Left sidebar (240px wide, brand logo "Photo Gallery", "WORKSPACE" label, nav items: Gallery, Albums, Shared, Notifications with unread count pill badge, Reports, bottom 3-color bar in green/blue/yellow) + Topbar (64px height, "Your workspace", avatar + email dropdown menu)
4. Badges: Ready (green), Processing (blue), Pending (yellow), Failed (rose), Access level (VIEW / COMMENT / EDIT), Resource type (ALBUM / MEDIA)
5. Avatar (initials fallback circle), Cards, Tabs (All / Ready / Processing / Pending / Failed), Pagination bar, Modal Dialog, Confirm Delete Dialog, Toast notification, Empty State, Error State, Loading Skeleton
6. Media Card (4:3 thumbnail, status badge top-right, filename, dimensions + file size + date)
7. Comment Item (avatar, author name, timestamp, body, Reply / View replies / Edit / Delete actions)
8. Report KPI Stat Tile (colored icon badge, uppercase label, large metric, sublabel)

SCREENS TO DESIGN (1440×900 desktop; also include 1–2 mobile 390×844 responsive previews)
1. Sign In (/login) — Soft pastel radial wash background (#E3F3EA, #E6EFFB, #FFF5D6 on #FAFAF7), centered white rounded card with logo, Email + Password inputs, "Forgot password?" link, Primary "Sign in" button, "Create an account" link, inline error banner variant.
2. Create Account (/register) — Same auth card layout with email, password rules hint, confirm password.
3. Verify Email & Forgot/Reset Password (/verify-email, /forgot-password, /reset-password) — Clean status/form cards.
4. Gallery (/gallery) — Inside AppLayout sidebar shell. Header "Gallery" + "Refresh" & "Upload" buttons. Status filter Tabs (All, Ready, Processing, Pending, Failed). 4-column responsive photo card grid with thumbnails and status badges + Pagination.
5. Upload Images Modal (overlay on /gallery) — Dashed drag-and-drop dropzone ("JPEG, PNG, or WebP up to 20 MB each"), "Select files" button, upload queue list with progress bar, cancel/retry/done icons, summary counter.
6. Media Details (/media/:mediaId) — Breadcrumbs ("Gallery / filename"), actions ("View fullscreen", "Share", "Delete"), 2-column layout (large dark-framed image preview left, Details metadata card with Status, Format, Dimensions, Size, Processed date, Generated WebP Variants right), followed below by the threaded Comments section card.
7. Lightbox Viewer (fullscreen overlay) — Dark slate backdrop (#151C17/95%), filename + "1 of N" counter top-left, Zoom & Close buttons top-right, centered display image, Prev/Next arrow buttons.
8. Albums List (/albums) — Header with Sort dropdown ("Newest first") & "New album" button. 3-column album cards with tinted icon badge, title, updated date, description preview + Create Album modal.
9. Album Details (/albums/:albumId) — Breadcrumbs, actions ("Add media", "Share", "Edit", "Delete"), ordered 4-column photo grid with move-up / move-down / remove controls per card, Add Media Picker modal, Comments section below.
10. Share Resource Modal (overlay) — Toggle between "Public link" & "Specific user (UUID)", Permission select (VIEW / COMMENT / EDIT), optional expiration datetime, and a "Created" state showing a warning banner ("Copy this link now — it will only be shown once") + read-only URL input + Copy button.
11. Shared Management (/shared) — Tabs ("Shared by me" / "Shared with me"), status filter dropdown, list of share rows with resource/permission/status badges, resource ID, expiration, Open / Edit / Revoke buttons.
12. Public Share Page (/share/:token) — Minimal public header ("Photo Gallery" logo + "Open gallery" link, no sidebar). Shows resource badge + permission badge + album title + photo grid (or single large photo for MEDIA share) + lightbox + expired/invalid link empty state variant.
13. Notifications (/notifications) — Tabs ("All" / "Unread (N)"), Refresh button, list of event notifications (share created/revoked, comment created, processing failed) with channel icon, unread tint highlight, status badge, and "Mark as read" button.
14. Reports Dashboard (/reports) — Header with Refresh button, 4-column KPI stat tile grid (Media items, Albums, Total storage with original/variants split, Active shares, Comments, Failed processing, Notifications sent), 2-column chart cards ("Storage by image format" bar chart + "Items by processing status" donut/pie chart), and "Daily activity" card with From/To UTC date pickers, bar chart, and paginated table.
15. Profile & Account Settings (/settings/profile, /settings/account) — Initials avatar header, Display name & Bio form, Notification preferences toggles, Session management / Change password / Logout all devices.

INTERACTIVE PROTOTYPE CONNECTIONS
Wire clickable flows so a reviewer can step through:
- Login → Gallery → Click Upload → Upload Modal → Close
- Gallery → Click photo card → Media Details → Click image → Lightbox (Next/Prev/Close) → Click Share → Share Modal → Created link state
- Gallery sidebar → Albums → Click Album → Album Details → Add Media / Share / Comments
- Album/Media Share Link → Public Share Page (/share/:token)
- Sidebar → Shared → Edit/Revoke modal
- Sidebar → Notifications → Mark as read
- Sidebar → Reports (KPIs, charts, date filter)
- Topbar Avatar menu → Profile → Account settings → Sign out → Login
```

---

## 2. Design System Quick Reference (for Figma Variables / Styles)

| Token Name | Hex Value | Usage |
| --- | --- | --- |
| `brand/500` | `#238B62` | Primary buttons, active accents, links |
| `brand/700` | `#176B4B` | Active nav text, button hover, unread badge |
| `brand/50` | `#E3F3EA` | Active nav fill, soft mint intro/icon background |
| `accent/blue` | `#3979D5` | Processing badges, secondary chart/bar accent |
| `accent/blue-light` | `#E6EFFB` | Album card background wash |
| `accent/yellow` | `#F5C94F` | Pending badges, decorative intro accent |
| `accent/yellow-light` | `#FFF5D6` | Warm highlight wash |
| `surface/bg` | `#FAFAF7` | Main page canvas background |
| `surface/card` | `#FFFFFF` | Cards, sidebar, modals, topbar |
| `border/default` | `#E9EDE8` | Subtle card & layout dividers |
| `text/primary` | `#202820` | Headings and primary body text |
| `text/secondary` | `#536057` | Descriptions, metadata, inactive nav |
| `status/danger` | `#A44E55` | Error alerts, delete/revoke actions, Failed badge |
| `status/danger-bg` | `#FAF1F0` | Error alert & danger hover background |

---

## 3. Exact Screenshot Checklist (Take These from `http://localhost:8080`)

If you attach screenshots to Figma AI (or trace/import them), take **clean 1440×900 desktop screenshots** (hide browser bookmarks bar with `Ctrl+Shift+B`, use synthetic/test photos only — no real personal data):

### Priority 1 — Must-Have Core Flow (8 screenshots)
1. **`01-login.png`** — `/login` (normal clean state)
2. **`02-gallery.png`** — `/gallery` (with at least 3–4 `READY` photos showing thumbnails + badges)
3. **`03-upload-modal.png`** — `/gallery` with the **Upload images** dialog open
4. **`04-media-detail.png`** — `/media/<id>` showing preview image, Details card, and Comments section
5. **`05-albums-list.png`** — `/albums` (with 2–3 created albums)
6. **`06-album-detail.png`** — `/albums/<id>` showing ordered photos + Add media/Share/Edit/Delete buttons + Comments
7. **`07-share-dialog-and-public.png`** — Public share modal (showing the one-time link warning) **and** `/share/<token>` open in Incognito (`07b-public-share.png`)
8. **`08-reports.png`** — `/reports` showing KPI tiles, bar/pie charts, and Daily activity section

### Priority 2 — Complete Coverage (5 more screenshots)
9. **`09-register.png`** — `/register`
10. **`10-lightbox.png`** — Fullscreen lightbox overlay open on a photo
11. **`11-shared-management.png`** — `/shared` showing outgoing share rows (`active`)
12. **`12-notifications.png`** — `/notifications` showing notifications (at least 1 unread + 1 read)
13. **`13-profile-settings.png`** — `/settings/profile`

### Priority 3 — Bonus Polish (for full Figma rubric marks)
14. **`14-gallery-mobile.png`** — DevTools responsive view (`390×844`) of `/gallery` with mobile menu closed or open
15. **`15-error-or-empty-state.png`** — Empty status tab (e.g., `Failed` tab) or expired share link (`/share/invalid-token`)

---

## 4. What Makes a Figma Submission Score Full Marks (SWEG5107 Section 3)

Arrange your Figma file into **4 neat pages**:
1. **`01 – Foundations & Wireframes`** — Color/text/radius Styles/Variables + quick low-fi grayscale wireframes of the 4 main flows (Auth, Upload/Gallery, Albums/Share, Reports).
2. **`02 – Component Library`** — Shared reusable Figma Components (Buttons, Inputs, Sidebar, Badges, Cards, Modals, Tabs, Toast, Empty/Error states).
3. **`03 – High-Fidelity Screens`** — The 13–15 screens above arranged left-to-right by flow, plus 1–2 mobile (`390×844`) frames.
4. **`04 – Interactive Prototype`** — Prototype arrows connecting Login → Gallery → Upload → Media Detail → Lightbox → Albums → Share → Public Share → Notifications → Reports. Set link access to **"Anyone with the link can view"** and paste the Figma URL into your GitHub `README.md` and SWEG5107 report.
