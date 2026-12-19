import { LedgersSubNav } from "@/components/ledgers/LedgerUI";

export default function LedgersLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <LedgersSubNav />
      {children}
    </>
  );
}
