import { useEffect, useRef, useState } from "react";

/** Consume the canonical create URL once, after the original session resolves. */
export function usePersonCreateIntent({
  requested,
  principal,
  identity,
  pending,
  canCreate,
}: {
  requested: boolean;
  principal: string | null;
  identity: string;
  pending: boolean;
  canCreate: boolean;
}) {
  const consumed = useRef(!requested);
  const owner = useRef(principal);
  const lastIdentity = useRef(identity);
  const [draft, setDraft] = useState({ identity, open: false });
  useEffect(() => {
    if (lastIdentity.current !== identity || pending || !canCreate) {
      lastIdentity.current = identity;
      setDraft((current) =>
        current.open || current.identity !== identity ? { identity, open: false } : current,
      );
    }
    if (consumed.current) return;
    if (owner.current && principal !== owner.current) {
      consumed.current = true;
      return;
    }
    if (principal) owner.current = principal;
    if (pending) return;
    consumed.current = true;
    if (canCreate && principal) setDraft({ identity, open: true });
  }, [identity, principal, pending, canCreate]);
  return {
    open: draft.open && draft.identity === identity && canCreate && !pending,
    setOpen: (open: boolean) => {
      if (!open || (canCreate && !pending && principal)) setDraft({ identity, open });
    },
  };
}
