import { useQuery } from '@tanstack/react-query';
import { CheckCircle2Icon, ClockIcon } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { orderApi } from '@/lib/endpoints';
import { qk } from '@/lib/query-keys';
import type { OrderItem, OrderStatus } from '@/lib/types';

export function useOrders() {
  return useQuery({ queryKey: qk.orders, queryFn: orderApi.list });
}

export function OrderStatusPill({ status }: { status: OrderStatus }) {
  return status === 'paid' ? (
    <Badge tone="green">
      <CheckCircle2Icon /> Paid
    </Badge>
  ) : (
    <Badge tone="amber">
      <ClockIcon /> Pending payment
    </Badge>
  );
}

export const SOURCE_LABEL: Record<OrderItem['source'], string> = {
  cart: 'Cart',
  buy_now: 'Buy-Now',
  auction_win: 'Auction win',
};
