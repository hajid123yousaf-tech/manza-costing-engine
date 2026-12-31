import { InventorySubNav } from "@/components/inventory/InventoryUI";

export default function InventoryLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <InventorySubNav />
      {children}
    </>
  );
}
