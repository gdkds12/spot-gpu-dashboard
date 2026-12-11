// GPU 이름 정규화와 인스턴스 → GPU 사양 표.
// 표의 사양은 각 클라우드 문서 기준이며, 새 인스턴스가 나오면 여기에 한 줄 추가하면 됩니다.

/** 정규화된 GPU 모델명과 기본 VRAM(GB) */
const CANON = [
  // [정규식, 모델명, 기본 VRAM]
  [/GB200/i, 'GB200', 186],
  [/B300/i, 'B300', 288],
  [/B200/i, 'B200', 180],
  [/GH200/i, 'GH200', 96],
  [/H200/i, 'H200', 141],
  [/H800/i, 'H800', 80],
  [/H20\b/i, 'H20', 96],
  [/H100.?NVL(?!ink)|NVL(?!ink).*H100/i, 'H100 NVL', 94],
  [/H100/i, 'H100', 80],
  [/A800/i, 'A800', 80],
  [/A100.*80|80.*A100/i, 'A100 80GB', 80],
  [/A100/i, 'A100 40GB', 40],
  [/L40S/i, 'L40S', 48],
  [/L40/i, 'L40', 48],
  [/\bL20\b/i, 'L20', 48],
  [/\bA40\b/i, 'A40', 48],
  [/\bL4\b|_L4$|^L4$/i, 'L4', 24],
  [/A10G/i, 'A10G', 24],
  [/\bA10\b|^A10$/i, 'A10', 24],
  [/A6000|A 6000/i, 'RTX A6000', 48],
  [/6000.*Ada|Ada.*6000/i, 'RTX 6000 Ada', 48],
  [/PRO.?6000|6000.*Blackwell/i, 'RTX PRO 6000', 96],
  [/A5000/i, 'RTX A5000', 24],
  [/A4500/i, 'RTX A4500', 20],
  [/A4000/i, 'RTX A4000', 16],
  [/5090/i, 'RTX 5090', 32],
  [/5080/i, 'RTX 5080', 16],
  [/4090/i, 'RTX 4090', 24],
  [/4080/i, 'RTX 4080', 16],
  [/4070.?Ti/i, 'RTX 4070 Ti', 12],
  [/4070/i, 'RTX 4070', 12],
  [/4060.?Ti/i, 'RTX 4060 Ti', 16],
  [/4060/i, 'RTX 4060', 8],
  [/3090/i, 'RTX 3090', 24],
  [/3080.?Ti/i, 'RTX 3080 Ti', 12],
  [/3080/i, 'RTX 3080', 10],
  [/3070/i, 'RTX 3070', 8],
  [/3060.?Ti/i, 'RTX 3060 Ti', 8],
  [/3060/i, 'RTX 3060', 12],
  [/2080.?Ti/i, 'RTX 2080 Ti', 11],
  [/V100.*32|32.*V100/i, 'V100 32GB', 32],
  [/V100/i, 'V100', 16],
  [/P100/i, 'P100', 16],
  [/P40\b/i, 'P40', 24],
  [/P4\b/i, 'P4', 8],
  [/T4G/i, 'T4G', 16],
  [/\bT4\b|Tesla.?T4|_T4/i, 'T4', 16],
  [/K80/i, 'K80', 12],
  [/M60/i, 'M60', 8],
  [/MI300X/i, 'MI300X', 192],
  [/MI250/i, 'MI250', 128],
  [/V520/i, 'Radeon Pro V520', 8],
];

/**
 * 여러 형식의 GPU 이름을 하나로 맞춥니다.
 * 예: "RTX_4090" → "RTX 4090", "Nvidia Tesla T4" → "T4", "NVIDIA H100 80GB HBM3" → "H100"
 */
export function normalizeGpu(raw) {
  if (!raw) return { model: 'unknown', vram: null };
  const s = String(raw).replace(/_/g, ' ');
  for (const [re, model, vram] of CANON) {
    if (re.test(s)) return { model, vram };
  }
  return { model: s.replace(/^(nvidia|amd)\s+/i, '').trim(), vram: null };
}

// ---------------- AWS ----------------
// 인스턴스 타입 → [GPU 모델, GPU 수, GPU당 VRAM]
const AWS_FAMILY = {
  g4dn: ['T4', 16, { 'xlarge': 1, '2xlarge': 1, '4xlarge': 1, '8xlarge': 1, '16xlarge': 1, '12xlarge': 4, 'metal': 8 }],
  g4ad: ['Radeon Pro V520', 8, { 'xlarge': 1, '2xlarge': 1, '4xlarge': 1, '8xlarge': 2, '16xlarge': 4 }],
  g5: ['A10G', 24, { 'xlarge': 1, '2xlarge': 1, '4xlarge': 1, '8xlarge': 1, '16xlarge': 1, '12xlarge': 4, '24xlarge': 4, '48xlarge': 8 }],
  g5g: ['T4G', 16, { 'xlarge': 1, '2xlarge': 1, '4xlarge': 1, '8xlarge': 1, '16xlarge': 2, 'metal': 2 }],
  g6: ['L4', 24, { 'xlarge': 1, '2xlarge': 1, '4xlarge': 1, '8xlarge': 1, '16xlarge': 1, '12xlarge': 4, '24xlarge': 4, '48xlarge': 8 }],
  gr6: ['L4', 24, { '4xlarge': 1, '8xlarge': 1 }],
  g6e: ['L40S', 48, { 'xlarge': 1, '2xlarge': 1, '4xlarge': 1, '8xlarge': 1, '16xlarge': 1, '12xlarge': 4, '24xlarge': 4, '48xlarge': 8 }],
  g7e: ['RTX PRO 6000', 96, { '2xlarge': 1, '4xlarge': 1, '8xlarge': 1, '12xlarge': 2, '24xlarge': 4, '48xlarge': 8 }],
  p3: ['V100', 16, { '2xlarge': 1, '8xlarge': 4, '16xlarge': 8 }],
  p3dn: ['V100 32GB', 32, { '24xlarge': 8 }],
  p4d: ['A100 40GB', 40, { '24xlarge': 8 }],
  p4de: ['A100 80GB', 80, { '24xlarge': 8 }],
  p5: ['H100', 80, { '4xlarge': 1, '48xlarge': 8 }],
  p5e: ['H200', 141, { '48xlarge': 8 }],
  p5en: ['H200', 141, { '48xlarge': 8 }],
  'p6-b200': ['B200', 180, { '48xlarge': 8 }],
};

export function awsGpuSpec(instanceType) {
  const [family, size] = String(instanceType).split('.');
  const f = AWS_FAMILY[family];
  if (!f || !f[2][size]) return null;
  return { model: f[0], vram: f[1], count: f[2][size] };
}

export function awsGpuInstanceTypes() {
  const out = [];
  for (const [family, [, , sizes]] of Object.entries(AWS_FAMILY)) {
    for (const size of Object.keys(sizes)) out.push(`${family}.${size}`);
  }
  return out;
}

// ---------------- Azure ----------------
// armSkuName 패턴 → [GPU 모델, GPU 수, VRAM]. GPU 수가 1보다 작으면 GPU를 나눠 쓰는 VM입니다.
const AZURE_RULES = [
  [/^Standard_NC(\d+)as_T4_v3$/, (m) => ['T4', { 4: 1, 8: 1, 16: 1, 64: 4 }[m[1]], 16]],
  [/^Standard_NC(\d+)r?s_v3$/, (m) => ['V100', { 6: 1, 12: 2, 24: 4 }[m[1]], 16]],
  [/^Standard_NC(\d+)ads_A100_v4$/, (m) => ['A100 80GB', { 24: 1, 48: 2, 96: 4 }[m[1]], 80]],
  [/^Standard_NC(\d+)adi?s_H100_v5$/, (m) => ['H100 NVL', { 40: 1, 80: 2 }[m[1]], 94]],
  [/^Standard_NCC(\d+)ads_H100_v5$/, (m) => ['H100 NVL', { 40: 1 }[m[1]], 94]],
  [/^Standard_NC(\d+)ads_A10_v4$/, (m) => ['A10', { 8: 1, 16: 1, 32: 2 }[m[1]], 24]],
  [/^Standard_NC(\d+)r?s_v2$/, (m) => ['P100', { 6: 1, 12: 2, 24: 4 }[m[1]], 16]],
  [/^Standard_NC(\d+)r?$/, (m) => ['K80', { 6: 1, 12: 2, 24: 4 }[m[1]], 12]],
  [/^Standard_ND96asr_v4$/, () => ['A100 40GB', 8, 40]],
  [/^Standard_ND96amsr_A100_v4$/, () => ['A100 80GB', 8, 80]],
  [/^Standard_ND96isr_H100_v5$/, () => ['H100', 8, 80]],
  [/^Standard_ND96isr_H200_v5$/, () => ['H200', 8, 141]],
  [/^Standard_ND96isr_MI300X_v5$/, () => ['MI300X', 8, 192]],
  [/^Standard_ND40rs_v2$/, () => ['V100 32GB', 8, 32]],
  [/^Standard_NV(\d+)ads_A10_v5$/, (m) => ['A10', { 6: 1 / 6, 12: 1 / 3, 18: 1 / 2, 36: 1, 72: 2 }[m[1]], 24]],
  [/^Standard_NV36adms_A10_v5$/, () => ['A10', 1, 24]],
  [/^Standard_NV(\d+)s_v3$/, (m) => ['M60', { 12: 1, 24: 2, 48: 4 }[m[1]], 8]],
];

export function azureGpuSpec(armSkuName) {
  for (const [re, fn] of AZURE_RULES) {
    const m = re.exec(armSkuName || '');
    if (m) {
      const [model, count, vram] = fn(m);
      if (!count) return null;
      return { model, count, vram };
    }
  }
  return null;
}
