import { requireAccess } from "@/auth/guard";
import { ChallanForm } from "@/components/challans/challan-form";
import { PageHeader } from "@/components/shell/page-header";

export const metadata = { title: "Write a challan" };

export default async function NewChallanPage() {
  await requireAccess("challan", "write");
  return (
    <div className="space-y-6">
      <PageHeader
        title="Write a challan"
        description="For anything that goes out and is not already covered. Material sent for a process and a party's goods going home are written for you when you record the movement."
      />
      <ChallanForm />
    </div>
  );
}
