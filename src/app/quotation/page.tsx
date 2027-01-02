"use client";

import { useState } from "react";
import { Plus, Printer, X } from "lucide-react";
import { EditOnly, useAuth } from "@/lib/auth";
import { todayIso } from "@/lib/attendanceSalary";
import { useFormDraft } from "@/lib/useFormDraft";
import { DraftBanner } from "@/components/DraftBanner";
import { Button, Card, Field } from "@/components/ui";
import { PRICE_TERMS, QuotationDocument, priceText, toNum, type PriceTerm } from "@/components/QuotationDocument";

const CURRENCIES = ["USD", "EUR", "GBP", "PKR", "AED", "Other"];

interface ManualRow {
  id: number;
  item: string;
  size: string;
  fabric: string;
  /** Typed price per piece in the chosen currency, before freight and insurance. */
  price: string;
}

const emptyRow = (id: number): ManualRow => ({ id, item: "", size: "", fabric: "", price: "" });

/**
 * Manual quotation: everything is typed in and nothing is saved. Freight and
 * insurance are added into each price and never shown separately.
 */
export default function ManualQuotationPage() {
  const { can } = useAuth();
  const allowed = can("quotation", "view");
  const [customer, setCustomer] = useState("");
  const [contact, setContact] = useState("");
  const [dateText, setDateText] = useState(todayIso);
  const [daysText, setDaysText] = useState("15");
  const [term, setTerm] = useState<PriceTerm>("FOB");
  const [port, setPort] = useState("");
  const [currencyChoice, setCurrencyChoice] = useState("USD");
  const [otherCurrency, setOtherCurrency] = useState("");
  const [freight, setFreight] = useState("0");
  const [insurance, setInsurance] = useState("0");
  const [rows, setRows] = useState<ManualRow[]>([emptyRow(1)]);

  const draft = useFormDraft(
    "quotation",
    { customer, contact, dateText, daysText, term, port, currencyChoice, otherCurrency, freight, insurance, rows },
    (v) => {
      setCustomer(v.customer);
      setContact(v.contact);
      setDateText(v.dateText);
      setDaysText(v.daysText);
      setTerm(v.term);
      setPort(v.port);
      setCurrencyChoice(v.currencyChoice);
      setOtherCurrency(v.otherCurrency);
      setFreight(v.freight);
      setInsurance(v.insurance);
      setRows(v.rows);
    },
    { active: can("quotation", "edit") },
  );

  if (!allowed) return null;

  const usesFreight = term !== "FOB";
  const currency = currencyChoice === "Other" ? otherCurrency.trim() || "currency" : currencyChoice;
  const extra = (usesFreight ? toNum(freight) : 0) + (term === "CIF" ? toNum(insurance) : 0);
  const validDays = Math.max(0, Math.trunc(toNum(daysText)));
  // A cleared date box falls back to today.
  const [y, m, d] = (dateText || todayIso()).split("-").map(Number);
  const date = new Date(y, m - 1, d);
  const validUntil = new Date(y, m - 1, d + validDays);

  function patchRow(id: number, patch: Partial<ManualRow>) {
    setRows((list) => list.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  }

  return (
    <>
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3 print:hidden">
        <h1 className="text-[1.4rem] font-semibold text-ink">Quotation</h1>
        <Button variant="primary" onClick={() => window.print()}>
          <Printer size={16} /> Print
        </Button>
      </div>

      <Card className="mb-5 p-5 print:hidden">
        <DraftBanner draft={draft} />
        <div className="mb-4 flex flex-wrap items-end gap-4">
          <div className="w-[16rem]">
            <Field label="Customer name">
              <input className="field" value={customer} onChange={(e) => setCustomer(e.target.value)} />
            </Field>
          </div>
          <div className="w-[16rem]">
            <Field label="Customer contact (optional)">
              <input className="field" value={contact} onChange={(e) => setContact(e.target.value)} />
            </Field>
          </div>
          <div className="w-[11rem]">
            <Field label="Date">
              <input type="date" className="field" value={dateText} onChange={(e) => setDateText(e.target.value)} />
            </Field>
          </div>
          <div className="w-[9rem]">
            <Field label="Valid for days">
              <input type="number" min="0" step="1" className="field" value={daysText} onChange={(e) => setDaysText(e.target.value)} />
            </Field>
          </div>
          <div className="w-[9rem]">
            <Field label="Price terms">
              <select className="field" value={term} onChange={(e) => setTerm(e.target.value as PriceTerm)}>
                {PRICE_TERMS.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </Field>
          </div>
          <div className="w-[9rem]">
            <Field label="Currency">
              <select className="field" value={currencyChoice} onChange={(e) => setCurrencyChoice(e.target.value)}>
                {CURRENCIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </Field>
          </div>
          {currencyChoice === "Other" ? (
            <div className="w-[11rem]">
              <Field label="Other currency">
                <input
                  className="field"
                  value={otherCurrency}
                  onChange={(e) => setOtherCurrency(e.target.value)}
                  placeholder="e.g. CAD"
                />
              </Field>
            </div>
          ) : null}
          {usesFreight ? (
            <>
              <div className="w-[14rem]">
                <Field label="Destination port">
                  <input className="field" value={port} onChange={(e) => setPort(e.target.value)} placeholder="e.g. New York" />
                </Field>
              </div>
              <div className="w-[12rem]">
                <Field label={`Freight per piece (${currency})`}>
                  <input type="number" step="0.001" className="field" value={freight} onChange={(e) => setFreight(e.target.value)} />
                </Field>
              </div>
            </>
          ) : null}
          {term === "CIF" ? (
            <div className="w-[12rem]">
              <Field label={`Insurance per piece (${currency})`}>
                <input type="number" step="0.001" className="field" value={insurance} onChange={(e) => setInsurance(e.target.value)} />
              </Field>
            </div>
          ) : null}
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[44rem] text-[0.88rem]">
            <thead>
              <tr className="text-left text-ink">
                <th className="w-10 p-1 font-medium">No.</th>
                <th className="p-1 font-medium">Item</th>
                <th className="p-1 font-medium">Size</th>
                <th className="p-1 font-medium">Fabric</th>
                <th className="w-[10rem] p-1 font-medium">Price ({currency} per piece)</th>
                <th className="w-10 p-1" />
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={r.id}>
                  <td className="p-1 text-ink-soft">{i + 1}</td>
                  {(["item", "size", "fabric"] as const).map((key) => (
                    <td key={key} className="p-1">
                      <input
                        className="field"
                        value={r[key]}
                        onChange={(e) => patchRow(r.id, { [key]: e.target.value })}
                        aria-label={`Row ${i + 1} ${key}`}
                      />
                    </td>
                  ))}
                  <td className="p-1">
                    <input
                      type="number"
                      step="0.001"
                      className="field"
                      value={r.price}
                      onChange={(e) => patchRow(r.id, { price: e.target.value })}
                      aria-label={`Row ${i + 1} price`}
                    />
                  </td>
                  <td className="p-1">
                    <EditOnly>
                      <Button
                        variant="ghost"
                        className="px-2.5 text-danger-ink"
                        onClick={() => setRows((list) => list.filter((x) => x.id !== r.id))}
                      >
                        <X size={15} /> Remove
                      </Button>
                    </EditOnly>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <EditOnly>
          <Button className="mt-3" onClick={() => setRows((list) => [...list, emptyRow(Math.max(0, ...list.map((r) => r.id)) + 1)])}>
            <Plus size={16} /> Add row
          </Button>
        </EditOnly>
      </Card>

      <QuotationDocument
        date={date}
        validUntil={validUntil}
        validDays={validDays}
        term={term}
        port={port}
        currency={currency}
        customer={
          <>
            <p className="py-1.5 text-[0.95rem]">{customer}</p>
            {contact.trim() ? <p className="text-[0.85rem]">{contact}</p> : null}
          </>
        }
      >
        {rows.map((r, i) => (
          <tr key={r.id} className={i % 2 === 1 ? "bg-[#EEF2F8]" : "bg-white"}>
            <td className="px-3 py-2.5">{i + 1}</td>
            <td className="px-3 py-2.5">{r.item}</td>
            <td className="px-3 py-2.5">{r.size}</td>
            <td className="px-3 py-2.5">{r.fabric}</td>
            <td className="whitespace-nowrap px-3 py-2.5 text-right font-bold text-[#1F3A5F]">
              {r.price.trim() === "" ? "" : priceText(toNum(r.price) + extra, currency)}
            </td>
          </tr>
        ))}
      </QuotationDocument>
    </>
  );
}
