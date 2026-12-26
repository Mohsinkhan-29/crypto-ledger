'use client';
import { Card } from '@/components/ui';
import { HoldingsTable } from '@/components/holdings';

export default function Holdings() {
  return (
    <Card title="Current holdings">
      <HoldingsTable />
    </Card>
  );
}
