import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import type { ProductDetail } from '@/lib/types';

export function ProductDetails({ product }: { product: ProductDetail }) {
  const specs = Object.entries(product.specs ?? {});
  return (
    <Card>
      <CardHeader>
        <CardTitle>About this item</CardTitle>
      </CardHeader>
      <CardContent className="space-y-5">
        <p className="text-sm leading-relaxed whitespace-pre-line text-foreground/90">{product.description}</p>
        {product.tags.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {product.tags.map((t) => (
              <span key={t} className="rounded-full bg-muted px-2.5 py-0.5 text-xs text-muted-foreground">
                #{t}
              </span>
            ))}
          </div>
        )}
        {specs.length > 0 && (
          <div>
            <h3 className="mb-2 text-sm font-semibold">Specifications</h3>
            <div className="overflow-hidden rounded-lg border">
              <table className="w-full text-sm">
                <tbody>
                  {specs.map(([k, v]) => (
                    <tr key={k} className="border-b last:border-b-0 odd:bg-muted/50">
                      <th scope="row" className="w-2/5 px-3 py-2 text-left align-top font-medium text-muted-foreground">
                        {k}
                      </th>
                      <td className="px-3 py-2">{v}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
