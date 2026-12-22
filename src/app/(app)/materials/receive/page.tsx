import type { Metadata } from "next";
import Link from "next/link";

import { requireAccess } from "@/auth/guard";
import { GrnForm } from "@/components/materials/grn-form";
import { listCategories, listMaterialOptions, listTypes } from "@/modules/materials/queries";

export const metadata: Metadata = { title: "Receive material · JSS MIS" };

export default async function ReceivePage({
  searchParams,
}: {
  searchParams: Promise<{ material?: string }>;
}) {
  await requireAccess("material", "write");
  const { material } = await searchParams;
  /*
   * Categories and types are fetched so a material can be created from the
   * receipt itself: the SKU is built from their codes, so neither can be
   * guessed. Two small reference tables, loaded alongside the material list.
   */
  const [materials, categories, types] = await Promise.all([
    listMaterialOptions(),
    listCategories(),
    listTypes(),
  ]);

  /*
   * 5xl, not 4xl: a line here carries seven columns, and at 4xl the two
   * free-text ones had to be squeezed to about 100px to leave the material
   * name readable. The Receipt card above is a two-column grid and simply
   * breathes at the wider measure.
   */
  return (
    <div className="max-w-5xl">
      <Link href="/materials" className="text-muted-foreground text-[13px] hover:underline">
        ← Materials
      </Link>
      <h1 className="page-title mt-2">Receive material</h1>
      <p className="text-muted-foreground mt-1 text-[13px]">
        One vendor document per receipt. Every line becomes a batch that issues draw from.
      </p>
      <div className="mt-8">
        <GrnForm
          materials={materials}
          categories={categories}
          types={types}
          presetMaterialId={material}
        />
      </div>
    </div>
  );
}
