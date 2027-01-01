import { requireAccess } from "@/auth/guard";
import { QuotationForm } from "@/components/quotations/quotation-form";
import { PageHeader } from "@/components/shell/page-header";
import { clientsForQuotation } from "@/modules/quotations/queries";

export const metadata = { title: "New quotation" };

export default async function NewQuotationPage() {
  await requireAccess("quotation", "write");
  const clients = await clientsForQuotation();

  return (
    <div className="space-y-6">
      <PageHeader
        title="New quotation"
        description="Starts as a draft. It takes its QT number when you issue it, so nothing is wasted if this one is never sent."
      />
      <QuotationForm clients={clients} />
    </div>
  );
}
