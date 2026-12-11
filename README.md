# HRI (الهري)

Point of sale, stock and customer credit for Moroccan shops: hanouts, attars, wholesalers, hardware stores and parapharmacies. Arabic first (right to left), with French and English.

HRI is the first app of a planned suite of SaaS products built for Morocco.

## Status

Concept stage. The concept and the screen designs are waiting for approval. No product code has been written yet; the build starts after the concept is approved.

## What is in this repository

| Path | What it holds |
|---|---|
| `docs/concept.md` | The full product concept: vision, users, modules, Moroccan specifics, flows, data model, design system, pricing, tech stack and roadmap |
| `design/screens/` | Source of the clickable screen mockups (one `.dc.html` file per screen, laid out by `canvas.json`) |

## The screens

| File | Screen |
|---|---|
| `Main.dc.html` | Point of sale (الكاسة), with a live Arabic / French / English switch |
| `Dashboard.dc.html` | Owner dashboard |
| `Credit.dc.html` | Customer credit (الكريدي): debts, payments, WhatsApp reminders |
| `Stock.dc.html` | Stock status, transfers between warehouses, inventory count |
| `Admin.dc.html` | Admin hub (الإدارة) and closing the day |
| `Mobile.dc.html` | Owner phone app |
| `System.dc.html` | Design system: colors, type, components, receipt |

The mockups use sample data. They are design files for a design canvas, not the product itself.
