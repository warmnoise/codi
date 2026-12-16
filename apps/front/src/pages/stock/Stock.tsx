import ManualProductCard from "./components/ManualProductCard";
import RegisterSupplierCard from "./components/RegisterSupplierCard";
import { useStockManager } from "./hooks/useStockManager";

function Stock() {
  const { products, suppliers, addProduct, addSupplier } = useStockManager();

  return (
    <main className="w-full px-4 py-3.5 flex flex-col gap-3 text-black">
      <header className="shrink-0 flex items-end justify-between gap-2">
        <div className="flex flex-col gap-1">
          <span className="w-fit bg-blue-neo neo-border-sm px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wide">
            Inventario y compras
          </span>
          <h1 className="text-2xl font-bold tracking-tight leading-none">
            Stock
          </h1>
        </div>

        <div className="shrink-0 flex items-center gap-1.5 font-mono text-[10px] font-bold uppercase tabular-nums">
          <span className="bg-white neo-border-sm px-1.5 py-0.5">
            Prod: {products.length}
          </span>
          <span className="bg-white neo-border-sm px-1.5 py-0.5">
            Prov: {suppliers.length}
          </span>
        </div>
      </header>

      <ManualProductCard onSaveProduct={addProduct} />

      {products.length > 0 && (
        <section className="bg-white neo-border p-3 flex flex-col gap-2">
          <h2 className="font-mono text-[10px] font-bold uppercase tracking-wide text-black/70">
            Productos registrados ({products.length})
          </h2>
          <ul className="divide-y-2 divide-dashed divide-lilac-light">
            {products.map((p) => (
              <li key={p.id} className="py-1.5 flex items-center justify-between gap-2 text-xs">
                <div className="min-w-0">
                  <p className="font-bold truncate">{p.name}</p>
                  <p className="font-mono text-[10px] text-black/65 truncate">
                    {p.barcode ?? p.sku ?? "Sin código"}
                  </p>
                </div>
                <span className="shrink-0 bg-yellow-neo neo-border-sm px-2 py-0.5 font-mono text-[10px] font-bold tabular-nums">
                  {p.salePrice !== null ? `$${p.salePrice.toFixed(2)}` : "S/P"}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <RegisterSupplierCard onSaveSupplier={addSupplier} />
    </main>
  );
}

export default Stock;
