import { notFound } from "next/navigation";

import { requireAccess } from "@/auth/guard";
import { ChallanForm } from "@/components/challans/challan-form";
import { PageHeader } from "@/components/shell/page-header";
import { getChallan } from "@/modules/challans/queries";

export const metadata = { title: "Correct a challan" };

export default async function EditChallanPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await requireAccess("challan", "write");
  const { id } = await params;
  const doc = await getChallan(id);
  if (!doc) notFound();

  return (
    <div className="space-y-6">
      <PageHeader
        title={`Correct ${doc.challanNo}`}
        description="The number and the date cannot change — they are what the register is checked against. Void and write again if either is wrong."
      />
      <ChallanForm
        values={{
          id: doc.id,
          challanNo: doc.challanNo,
          challanDate: doc.challanDate,
          kind: doc.kind,
          origin: doc.origin,
          partyName: doc.partyName,
          partyAddress: doc.partyAddress,
          partyGstin: doc.partyGstin,
          shipTo: doc.shipTo,
          vehicleNo: doc.vehicleNo,
          transporter: doc.transporter,
          ewayBillNo: doc.ewayBillNo,
          remarks: doc.remarks,
          items: doc.items.map((i) => ({
            lineNo: i.lineNo,
            description: i.description,
            qty: i.qty,
            unit: i.unit,
            remarks: i.remarks,
          })),
        }}
      />
    </div>
  );
}
