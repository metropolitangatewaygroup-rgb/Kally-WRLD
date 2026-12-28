# Kally Wrld Demo Guide

All demo changes are simulated and saved in the current browser only. Do not enter real payment details, private audio, or actual bank information. Use **Reset demo data** in the amber bar to return to the seeded empty state.

## Walk the product

1. Open **Create account**, choose Artist or Label, enter an email and unique username, then use demo code `123456`.
2. Create a release. Pick a format and plan, add release details, upload WAV/FLAC audio, then add a JPG/PNG cover that is exactly 3000×3000. Confirm rights and select stores.
3. Continue to **Mock Paystack checkout**. Choose simulated success, failure, or abandon. Success sends the release to review; failure leaves it available to retry; abandon leaves it unchanged.
4. Use the role selector to switch to **Staff**. Open the review queue, review the release, and approve or request changes. Approval simulates an ISRC for any track without one.
5. Mark store deliveries and then mark them live. Store transitions are added to the release timeline.
6. Switch to **Admin** → **Statements**. Use the sample CSV, run the dry-run, enter an amount in cents, and commit to write simulated earnings to the ledger.
7. Return to **Artist** → **Royalties** to view the ledger and NGN estimate. Add a demo bank account under **Payouts**, request a payout, and switch to Admin to approve, mark paid, or reject it.
8. Visit **Support** to create a ticket, then switch to Staff → **Support queue** to post a reply.

Four seeded demo accounts are available through the role switcher: artist, label, staff, and admin. The OTP shown in demo mode is always `123456`.

## Reset and transport

The role switcher is for testing each product surface; changing roles does not copy or expose real accounts. Reset clears demo accounts created during the walkthrough and restores the four role accounts, plans, stores, settings, and FX seed. It does not delete browser data outside the Kally demo key.

The app uses the same-origin API by default. To opt into this browser-only demo, set `NEXT_PUBLIC_USE_MOCKS=true` and restart the app. Demo state is isolated in this browser; it does not read session tokens or payment secrets.
