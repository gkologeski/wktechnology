# Calendar cancellation
- Cancellation uses exact Google IDs, explicit recurring IDs and escaped legacy timestamp children, scoped to account/workspace; only future occurrences are removed, preserving past history.
- Absence reconciliation is bounded and requires a readable calendar plus a definitive event 404/410/cancelled response; errors never authorize deletion.
- Timeline discard uses the authenticated caller, existing delete permission and owner/admin account RLS; it never sends Google DELETE requests.
