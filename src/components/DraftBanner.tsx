import { formatDateTime } from "@/lib/format";
import type { FormDraft } from "@/lib/useFormDraft";
import { Button } from "./ui";

/** Offers the draft that useFormDraft found. Goes at the top of the form. */
export function DraftBanner({ draft }: { draft: FormDraft }) {
  if (!draft.foundAt) return null;
  return (
    <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-hairline bg-draft-bg px-4 py-2 text-[0.88rem] text-draft-ink print:hidden">
      <span className="font-medium">Unsaved draft from {formatDateTime(draft.foundAt)} found.</span>
      <span className="flex gap-2">
        <Button className="px-3 py-1 text-[0.84rem]" onClick={draft.restore}>
          Restore
        </Button>
        <Button variant="ghost" className="px-3 py-1 text-[0.84rem]" onClick={draft.discard}>
          Discard
        </Button>
      </span>
    </div>
  );
}
