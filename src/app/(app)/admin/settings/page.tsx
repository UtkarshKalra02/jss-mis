import type { Metadata } from "next";
import Link from "next/link";

import { requireAccess } from "@/auth/guard";
import { AdcWindowForm } from "@/components/materials/adc-window-form";
import { GsmToleranceForm } from "@/components/materials/gsm-tolerance-form";
import { PaymentChaseWindowForm } from "@/components/job-work-in/payment-chase-window-form";
import { ChaseWindowForm } from "@/components/job-work-out/chase-window-form";
import { AtRiskWindowForm, AutoCloseBelowForm } from "@/components/stages/settings-form";
import { getPaymentChaseAfterDays } from "@/modules/job-work-in/queries";
import { getChaseAfterDays } from "@/modules/job-work-out/queries";
import { getAdcWindowDays, getGsmTolerancePct } from "@/modules/materials/queries";
import { getAtRiskWindowDays, getAutoCloseBelow } from "@/modules/stages/queries";

export const metadata: Metadata = { title: "Settings · JSS MIS" };

export default async function AdminSettingsPage() {
  await requireAccess("admin", "write");

  const [
    atRiskWindowDays,
    autoCloseBelow,
    gsmTolerancePct,
    adcWindowDays,
    chaseAfterDays,
    paymentChaseAfterDays,
  ] =
    await Promise.all([
      getAtRiskWindowDays(),
      getAutoCloseBelow(),
      getGsmTolerancePct(),
      getAdcWindowDays(),
      getChaseAfterDays(),
      getPaymentChaseAfterDays(),
    ]);

  return (
    <div>
      <Link href="/admin" className="text-muted-foreground text-[13px] hover:underline">
        ← Admin
      </Link>

      <h1 className="page-title mt-2">Settings</h1>
      <p className="text-muted-foreground mt-1 text-[13px]">
        Thresholds that would otherwise need a code change.
      </p>

      <section className="mt-6 rounded-lg border p-4">
        <AtRiskWindowForm current={atRiskWindowDays} />
      </section>

      {/* Next to the at-risk window deliberately: both are judgements about
          the committed date, one about when to worry and one about when to
          stop. */}
      <section className="mt-4 rounded-lg border p-4">
        <AutoCloseBelowForm current={autoCloseBelow} />
      </section>

      <section className="mt-4 rounded-lg border p-4">
        <GsmToleranceForm current={gsmTolerancePct} />
      </section>

      <section className="mt-4 rounded-lg border p-4">
        <AdcWindowForm current={adcWindowDays} />
      </section>

      {/* P18. Last, because it is the newest and the least settled: unlike the
          four above it, nobody has yet given a measured figure for it. */}
      <section className="mt-4 rounded-lg border p-4">
        <ChaseWindowForm current={chaseAfterDays} />
      </section>

      {/* P19. Next to the outward chase window because they are the same kind of
          judgement pointed at different people — and both are estimates. */}
      <section className="mt-4 rounded-lg border p-4">
        <PaymentChaseWindowForm current={paymentChaseAfterDays} />
      </section>

      <p className="text-muted-foreground mt-6 max-w-prose text-[13px]">
        This value is read by the database views themselves, not just by the app, so the
        dashboard, the item list and any report agree the moment it changes. There is no
        second copy of the number to keep in step.
      </p>
    </div>
  );
}
