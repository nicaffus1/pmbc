# Providence notification and design audit
Static source review, not a live delivery test.

| Workflow | Current source finding |
|---|---|
| New membership | Admin notice via Worker; approval itself not yet pushed |
| Regular worship assignment | New server-verified personal inbox and push request |
| Administrator substitute assignment | New server-verified personal inbox and push request |
| Nursery/CC administrator assignment | New server-verified personal inbox and push request |
| Availability reminders | Scheduled targeted notices |
| Absence, vacancy, acceptance | Existing roster alerts; approved substitute opt-outs apply |
| Substitute preference requests | Admin notice; approval of standing eligibility not yet individually notified |
| Nursery monthly opening | Scheduled subscriber notices; cancellation not yet instant |
| Church Needs | Daily subscribed alerts; offers not yet notified to author |
| Prayer | Review reminder for delegated prayer admins; answered prayer and new request notifications not automatic |
| Bulletin/events | Calendar/home and weekly digest; no individual publication push |
| Member/group communications | Existing scoped Worker and full admin sender |

Assignment notice is created after saved write; if browser closes or network fails before request, notice may not be created. Worker validates current assignment and ministry permission, uses deterministic document ID based on write version, filters approved recipients and enabled tokens. Existing batch claims prevent automatic resends but can leave partial delivery on failure. Direct Firestore writes outside app do not trigger new assignment notices. Removal/reassignment notice to previous assignee remains a gap. Existing Firebase Functions may duplicate certain legacy notices if separately deployed; verify actual deployment configuration. Test iOS installed PWA and Android with member, delegated admin and full admin accounts.

Design review: home responsibility card uses existing workflow rows; Sunday/Wed heading strips match nursery and volunteer alert headings; long descriptions wrap. Existing app has many legacy per-page styles and inline roster CSS; comprehensive visual/accessibility regression testing remains necessary. No global theme or navigation redesign.
