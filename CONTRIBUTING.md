---
title: Contributing to CloudBlueprint
description: Local development and contribution guidance.
---

## Get started

Use Node.js 22 or later. Run `npm install`, configure the app as described in the
[README](README.md), and start it with `npm run dev`.

The Next.js pages and API routes are in `src/app`, shared components are in `src/components`,
and server-side authentication and storage are in `src/lib`. Tests are in `tests`.

## Before submitting changes

Run `npm test`, `npm run lint`, and `npm run build`. Preserve user isolation and keep
credentials out of source control, logs, and client-side code.
