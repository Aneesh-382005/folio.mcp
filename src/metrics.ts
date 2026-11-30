type Metric = { event: 'cache' | 'tool' | 'github'; name: string; status: string; ms: number; bytes?: number; cost?: number };

export function metric(m: Metric) {
  console.log(JSON.stringify(m));
}
