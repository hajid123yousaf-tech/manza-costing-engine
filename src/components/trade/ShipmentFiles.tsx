"use client";

import { useState } from "react";
import { Check, Upload } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { rowsOf } from "@/lib/dataCache";
import { supabase } from "@/lib/supabase";
import { formatDate } from "@/lib/format";
import { dateLabel, num } from "@/lib/ledgers";
import { FILE_TYPES, clearShipments, errorText, isDate, type FileType, type LoadedShipment, type TradeFile } from "@/lib/trade";
import { useFormDraft } from "@/lib/useFormDraft";
import { DraftBanner } from "@/components/DraftBanner";
import { Dialog } from "@/components/inventory/InventoryUI";
import { ConfirmDialog } from "@/components/trade/TradeUI";
import { Button, ErrorNote, Field } from "@/components/ui";

const BUCKET = "trade-docs";
const MAX_BYTES = 10 * 1024 * 1024;
/** The allowed file name endings with the type each one is stored as. */
const MIME: Record<string, string> = { pdf: "application/pdf", jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png" };

const mimeOf = (file: File) => MIME[file.name.split(".").pop()?.toLowerCase() ?? ""];

function fileProblem(file: File): string | null {
  const mime = mimeOf(file);
  if (!mime || (file.type && file.type !== mime)) return "Choose a PDF, JPG or PNG file.";
  if (file.size === 0) return "This file is empty.";
  if (file.size > MAX_BYTES) return `This file is ${(file.size / 1024 / 1024).toFixed(1)} MB. The limit is 10 MB.`;
  return null;
}

/** crypto.randomUUID only exists on https pages, this works everywhere. */
function randomId(): string {
  const hex = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, "0")).join("");
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
}

const safeName = (name: string) => name.replace(/[^A-Za-z0-9._-]+/g, "_").slice(-80);

/** The documents of a shipment, with the files uploaded for each. */
export function DocumentChecklist({ data, onChanged }: { data: LoadedShipment; onChanged: () => Promise<void> }) {
  const { shipment: s, lines, files } = data;
  const { can } = useAuth();
  const canAdd = can("trade", "add");
  const canEdit = can("trade", "edit");
  const [uploading, setUploading] = useState<FileType | null>(null);
  const [deleting, setDeleting] = useState<TradeFile | null>(null);
  const [error, setError] = useState<string | null>(null);

  /** What counts as done without a file. */
  const numbers: Partial<Record<FileType, string | null>> = {
    commercial_invoice: s.shipment_no,
    bill_of_lading: s.bl_no,
    gd: s.gd_no,
    lc: s.lc_no,
    packing_list: s.direction === "export" && lines.some((l) => num(l.cartons) > 0) ? "Cartons entered" : null,
  };
  const required: FileType[] =
    s.direction === "export" ? ["commercial_invoice", "packing_list", "bill_of_lading", "gd"] : ["bill_of_lading", "gd", "commercial_invoice"];
  const rows = [...required, ...FILE_TYPES.map((t) => t.value).filter((t) => !required.includes(t))];
  const labelOf = (t: FileType) => FILE_TYPES.find((x) => x.value === t)!.label;

  async function view(file: TradeFile) {
    setError(null);
    // Opened at once, because browsers block a tab that opens after waiting.
    const tab = window.open("", "_blank");
    if (!tab) return setError("The browser blocked the new tab. Allow pop-ups for this site and try again.");
    tab.opener = null;
    const { data: signed, error: err } = await supabase.storage.from(BUCKET).createSignedUrl(file.file_path ?? "", 60);
    if (signed?.signedUrl) tab.location.href = signed.signedUrl;
    else {
      tab.close();
      setError(`The file could not be opened: ${err?.message ?? "unknown problem"}`);
    }
  }

  async function remove(file: TradeFile): Promise<string | null> {
    try {
      if (file.file_path) {
        const { error: err } = await supabase.storage.from(BUCKET).remove([file.file_path]);
        if (err) throw err;
      }
      const gone = await rowsOf(supabase.from("trade_files").delete().eq("id", file.id).select("id"));
      if (gone.length === 0) throw new Error("The file could not be deleted");
    } catch (e) {
      return errorText(e, "The file could not be deleted");
    }
    clearShipments();
    await onChanged();
    setDeleting(null);
    return null;
  }

  return (
    <>
      {error ? <ErrorNote message={error} /> : null}
      <ul className="divide-y divide-hairline">
        {rows.map((type) => {
          const own = files.filter((f) => f.doc_type === type);
          const number = numbers[type];
          return (
            <li key={type} className="py-2.5 text-[0.9rem]">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <span className="text-ink">{labelOf(type)}</span>
                <span className="flex items-center gap-3">
                  {number || own.length > 0 ? (
                    <span className="flex items-center gap-1.5 font-medium text-[#15803d]">
                      {number} <Check size={17} aria-label="Done" />
                    </span>
                  ) : (
                    <span className="text-ink-soft">{required.includes(type) ? "Pending" : "Optional"}</span>
                  )}
                  {canAdd ? (
                    <Button className="px-3 py-1 text-[0.84rem]" aria-label={`Upload ${labelOf(type)}`} onClick={() => setUploading(type)}>
                      <Upload size={14} /> Upload
                    </Button>
                  ) : null}
                </span>
              </div>
              {own.map((f) => (
                <div key={f.id} className="mt-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-xl bg-canvas px-3 py-2 text-[0.84rem]">
                  <div className="min-w-0">
                    <p className="break-all font-medium text-ink">{f.file_name || "File"}</p>
                    <p className="text-[0.78rem] text-ink-soft">
                      {[f.doc_no ? `No ${f.doc_no}` : null, f.doc_date ? `dated ${dateLabel(f.doc_date)}` : null, `uploaded ${formatDate(f.created_at)}`]
                        .filter(Boolean)
                        .join(", ")}
                      . By {f.created_by_email || "-"}
                    </p>
                    {f.note ? <p className="text-[0.78rem] text-ink-soft">{f.note}</p> : null}
                  </div>
                  <span className="flex shrink-0">
                    <Button variant="ghost" className="px-3 py-1 text-[0.84rem]" disabled={!f.file_path} onClick={() => void view(f)}>
                      View
                    </Button>
                    {canEdit ? (
                      <Button variant="ghost" className="px-3 py-1 text-[0.84rem] text-danger-ink" onClick={() => setDeleting(f)}>
                        Delete
                      </Button>
                    ) : null}
                  </span>
                </div>
              ))}
            </li>
          );
        })}
      </ul>

      {uploading ? (
        <UploadDialog
          shipmentId={s.id}
          type={uploading}
          onClose={() => setUploading(null)}
          onUploaded={async () => {
            clearShipments();
            await onChanged();
            setUploading(null);
          }}
        />
      ) : null}
      {deleting ? (
        <ConfirmDialog
          title="Delete file"
          text={`Delete ${deleting.file_name || "this file"}? This cannot be undone.`}
          confirmLabel="Delete file"
          danger
          onConfirm={() => remove(deleting)}
          onClose={() => setDeleting(null)}
        />
      ) : null}
    </>
  );
}

function UploadDialog({
  shipmentId,
  type,
  onUploaded,
  onClose,
}: {
  shipmentId: string;
  type: FileType;
  onUploaded: () => Promise<void>;
  onClose: () => void;
}) {
  const [form, setForm] = useState({ doc_type: type, doc_no: "", doc_date: "", note: "" });
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (patch: Partial<typeof form>) => setForm((f) => ({ ...f, ...patch }));
  // The chosen file itself cannot be kept.
  const draft = useFormDraft(`upload:${shipmentId}:${type}`, form, setForm);

  function close() {
    draft.clear();
    onClose();
  }

  async function save() {
    if (!file) return setError("Choose a file.");
    const problem = fileProblem(file);
    if (problem) return setError(problem);
    if (form.doc_date && !isDate(form.doc_date)) return setError("Enter a date from the year 2000 or later.");
    setBusy(true);
    setError(null);
    const path = `${shipmentId}/${randomId()}-${safeName(file.name)}`;
    const bucket = supabase.storage.from(BUCKET);
    try {
      const { error: uploadErr } = await bucket.upload(path, file, { contentType: mimeOf(file) });
      if (uploadErr) throw uploadErr;
      const { error: rowErr } = await supabase.from("trade_files").insert({
        shipment_id: shipmentId,
        doc_type: form.doc_type,
        doc_no: form.doc_no.trim() || null,
        doc_date: form.doc_date || null,
        note: form.note.trim() || null,
        file_path: path,
        file_name: file.name,
      });
      if (rowErr) {
        // The file must not stay behind without its row.
        await bucket.remove([path]);
        throw new Error(rowErr.message);
      }
    } catch (e) {
      setBusy(false);
      return setError(`The file was not saved: ${errorText(e, "unknown problem")}`);
    }
    draft.clear();
    await onUploaded();
  }

  return (
    <Dialog title="Upload document" onClose={close}>
      <DraftBanner draft={draft} />
      {error ? <ErrorNote message={error} /> : null}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="sm:col-span-2">
          <Field label="Document type">
            <select className="field" value={form.doc_type} onChange={(e) => set({ doc_type: e.target.value as FileType })}>
              {FILE_TYPES.map((t) => (
                <option key={t.value} value={t.value}>
                  {t.label}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <Field label="Document number">
          <input className="field" value={form.doc_no} onChange={(e) => set({ doc_no: e.target.value })} />
        </Field>
        <Field label="Document date">
          <input type="date" min="2000-01-01" className="field" value={form.doc_date} onChange={(e) => set({ doc_date: e.target.value })} />
        </Field>
        <div className="sm:col-span-2">
          <Field label="Note">
            <input className="field" value={form.note} onChange={(e) => set({ note: e.target.value })} />
          </Field>
        </div>
        <div className="sm:col-span-2">
          <Field label="File" hint="PDF, JPG or PNG, up to 10 MB">
            <input
              type="file"
              accept=".pdf,.jpg,.jpeg,.png"
              className="field"
              onChange={(e) => {
                const chosen = e.target.files?.[0] ?? null;
                setFile(chosen);
                setError(chosen ? fileProblem(chosen) : null);
              }}
            />
          </Field>
        </div>
      </div>
      <div className="mt-5 flex justify-end gap-2">
        <Button variant="ghost" disabled={busy} onClick={close}>
          Cancel
        </Button>
        <Button variant="primary" disabled={busy} onClick={() => void save()}>
          {busy ? "Uploading…" : "Upload"}
        </Button>
      </div>
    </Dialog>
  );
}
