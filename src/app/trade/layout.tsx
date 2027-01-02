import { TradeSubNav } from "@/components/trade/TradeUI";

export default function TradeLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <TradeSubNav />
      {children}
    </>
  );
}
