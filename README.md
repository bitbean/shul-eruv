# Brookwood 1 Eruv

Interactive eruv map for Jackson, NJ, built with React, TypeScript, Vite, and Leaflet.

[Open the live map](https://shul-eruv.vercel.app)

## How It Works

- **Print letter** opens a preview for 8.5 x 11 paper with adjustable map zoom.
- **Sign in with Google to edit** checks your verified email against the map's user list. Visitors can view and print without signing in.
- In **Edit map**, use **Edit notes** for the boundary notes or **Edit names** for the Vaad list on the right of the printed map. Add, edit or remove entries, then choose **Save to draft** and check the print preview.
- **Advanced JSON** opens the full current public draft. Use **Jump to field** to find a section. Invalid JSON or invalid map settings stay in the editor for correction. Use **Undo** to revert a draft change and **Save & Publish** to make it public.
- Only admins can **Show shuls** on the map and in print. In **Edit map → Show shuls → Add shul**, enter a name, click the map and drag the green pin to adjust it. **Save shul** saves the private pin immediately. To rename a shul, select its pin or label, or use **Edit shul**, then choose **Save shul name**. Press Enter for a manual line break.
- **Edit map → Manage users** lets admins add an email, change its role or remove access. The owner is protected. Adding an email grants access without sending an invitation.
- **Save & Publish** records the English and Hebrew publication dates in Jackson, NJ time. The Hebrew date changes at sunset. Print preview and the printed map show the Hebrew publication date at the top left. Visitors see the new version on their next page load. An older open tab cannot overwrite a newer version.
- **Version history → Load draft** opens a past revision for review. Publishing it creates a new revision.
- Unsaved edits stay in this browser for the same signed-in account. **Recover draft** restores them. Export JSON before clearing site data or transferring work to another computer. If another version has been published, export your draft and review the new map before reapplying changes.
- **Export JSON** and **Import JSON** work with public map data only. Never import private records. Publishing is limited to 950 KB of compact JSON.

Confirm current eruv status and exact boundaries with the eruv committee before relying on the map.

## Run Locally

Set `VITE_CARTO_BASEMAP_KEY` in `.env.local` for local use, or in Vercel's Environment Variables before deploying. Use a [CARTO Basemaps key](https://carto.com/basemaps/apikey/) restricted to the appropriate host. The key is visible in browser tile requests. Don't commit it.

If CARTO is unavailable or the key is missing, `npm run dev` tries [OpenStreetMap tiles](https://operations.osmfoundation.org/policies/tiles/) for a detailed background. Their styling differs from CARTO. Production builds skip this step. Both modes draw the bundled neighborhood streets and names when hosted tiles are unavailable.

```sh
npm install
npm run dev
```

The Vite development server edits the local JSON in memory. Use import and export for local work. It has no publishing endpoint. Use the live site to sign in and publish.

Run `npm test` and `npm run build` before release.

## Production

Firebase Auth uses Google with the public app configuration in `src/firebase-web.json`. Vercel serves `/api/map`. It validates Firebase signatures and checks the current user role inside every Firestore transaction. Only the production Vercel identity has the application database role via workload identity federation. No service account key is required. Firestore rules reject all direct browser access.

The live map is stored in `maps/current`. Each publish creates an immutable copy in `versions/{version}` with an author and timestamp. User roles live in `users/{lowercase email}`. Redeployment does not seed or overwrite any records.

Private shuls are stored as an array of names and positions in the Firestore document `private/shulNames` under `items`. The API checks the admin role for every read and write. Private changes save separately from public versions, drafts and JSON exports. Legacy password links no longer grant access.

For a new domain, update Firebase Auth authorized domains. For a new project or team, also update the provider in `api/map.ts` and the Google Cloud workload identity binding. Deploy changed rules with `firebase deploy --only firestore:rules --project brookwood-eruv-map`.

## Author and License

Author: Yehoshua Talansky.

The application source code is copyright © 2026 Yehoshua Talansky and is licensed under the [GNU General Public License, version 3](LICENSE) (`GPL-3.0-only`).

OpenStreetMap data, including `src/roads.json`, is credited to [OpenStreetMap contributors](https://www.openstreetmap.org/copyright) and licensed under [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/). Third-party dependencies retain their own licenses.

The app's **Source code** link points to the deployed commit on GitHub when Vercel provides the Git metadata. For other deployments, set `VITE_SOURCE_CODE_URL` at build time to a public URL for the source matching that build.
