"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/lib/auth";
import { DOC_KINDS, DOC_KIND_LIST, docModule } from "@/lib/inventory";
import { Spinner } from "@/components/ui";

/** The old documents list. Saved links open the first list the user may see. */
export default function InventoryDocumentsPage() {
  const router = useRouter();
  const { can } = useAuth();
  const first = DOC_KIND_LIST.find((k) => can(docModule(DOC_KINDS[k].type), "view"));
  const href = first ? DOC_KINDS[first].href : "/inventory";
  useEffect(() => {
    router.replace(href);
  }, [router, href]);
  return <Spinner label="Loading documents…" />;
}
