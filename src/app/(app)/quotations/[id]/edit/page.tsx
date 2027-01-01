import { notFound, redirect } from "next/navigation";

import { requireAccess } from "@/auth/guard";
import { QuotationForm } from "@/components/quotations/quotation-form";
import { PageHeader } from "@/components/shell/page-header";
import { clientsForQuotation, getQuotation } from "@/modules/quotations/queries";

export const metadata = { title: "Edit quotation" };

export default async function EditQuotationPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await requireAccess("quotation", "write");
  const { id } = await params;
  const [quote, clients] = await Promise.all([getQuotation(id), clientsForQuotation()]);
  if (!quote) notFound();

  /*
   * AN ISSUED QUOTATION IS NOT EDITED, and the screen refuses before the form
   * is even drawn rather than letting somebody retype a price and be told no on
   * submit. The action checks the same thing — this is the courtesy, that is
   * the rule.
   */
  if (quote.issuedAt !== null) redirect(`/quotations/${id}`);

  return (
    <div className="space-y-6">
      <PageHeader title={`Edit ${quote.quoteNo ?? "draft"}`} description="Still a draft, so anything here can change." />
      <QuotationForm
        clients={clients}
        values={{
          id: quote.id,
          quoteDate: quote.quoteDate,
          clientId: quote.clientId,
          clientName: quote.clientName,
          clientRef: quote.clientRef,
          subject: quote.subject,
          validityDays: quote.validityDays,
          paymentTerms: quote.paymentTerms,
          deliveryTerms: quote.deliveryTerms,
          freightTerms: quote.freightTerms,
          extraTerms: quote.extraTerms,
          notes: quote.notes,
          items: quote.items.map((i) => ({
            lineNo: i.lineNo,
            itemName: i.itemName,
            specifications: i.specifications,
            remarks: i.remarks,
            quantities: i.quantities.map((q) => ({ qty: q.qty, ratePerUnit: q.ratePerUnit })),
          })),
        }}
      />
    </div>
  );
}
