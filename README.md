# 스팟 GPU 가격 비교 대시보드

여러 클라우드의 스팟(중단될 수 있는 저가) GPU 가격을 **매시간** 모아 비교합니다.
수집은 상시 서버의 cron이 하고, 저장과 화면은 Cloudflare 무료 플랜(Workers + D1)이 맡습니다.

```
상시 서버 (cron 매시 7분)
  node collector/collect.mjs
    ├─ azure:NC / azure:ND / azure:NV  (Retail Prices API, 공개)
    ├─ oracle     (공개 가격표 × 50%)
    ├─ vast       (인터럽터블 입찰가)
    ├─ verda      (스팟 가격)
    ├─ runpod     (스팟 종료 → 온디맨드 비교용)
    ├─ shadeform  (여러 GPU 클라우드를 모은 중개 API의 spot 항목)
    ├─ hyperstack (가격표의 -spot 항목)
    ├─ salad      (분산 GPU, batch 우선순위 요금)
    ├─ novita     (GPU 인스턴스 스팟 가격)
    ├─ beam       (공개 가격 페이지 pricing.md의 스팟 표)
    ├─ aws        (기본 꺼짐, EC2 API 서명 호출 + Spot Advisor)
    ├─ gcp        (기본 꺼짐, Cloud Billing Catalog API)
    ├─ alibaba    (기본 꺼짐, ECS 스팟 가격 이력, 서명 호출)
    └─ tencent    (기본 꺼짐, CVM 스팟 가격, 서명 호출)
    → 공급자마다 POST /api/ingest  (Authorization: Bearer INGEST_TOKEN)

Cloudflare Worker (무료 플랜, cron 없음)
  POST /api/ingest   수집 결과 저장 → D1: snapshots(공급자별 최신 목록) + price_history(시간별 GPU 최저가)
  GET  /             대시보드 (public/)
  GET  /api/offers   최신 가격 전체
  GET  /api/history?gpu=H100&days=30   시간별 최저가 추이
```

클라우드 API 키는 서버의 `collector/.env`에만 있고, Cloudflare에는 `INGEST_TOKEN` 하나만 들어갑니다.
Worker는 받은 가격 목록을 다시 파싱하지 않고 그대로 저장·응답하므로 무료 플랜의 호출당 CPU 10ms 안에서 돕니다.

## 공급자와 켜고 끄기

`collector/.env`의 `PROVIDERS`로 고릅니다. 기본값은 `azure,oracle,vast,verda,runpod,shadeform,hyperstack,salad,novita,beam`이고, 대형 클라우드(AWS·GCP·알리바바·텐센트)는 기본으로 꺼 두었습니다.

| 공급자 | 기본 | 무엇을 | 키 | 비고 |
|---|---|---|---|---|
| Azure | 켜짐 | Spot VM (NC·ND·NV 계열) | 없음 | 같은 응답의 온디맨드 가격으로 할인율 계산. Linux만. `azure:NC`처럼 계열 하나만 고를 수 있음 |
| Oracle | 켜짐 | 선점형 GPU | 없음 | 선점형은 P100·V100만, 가격은 온디맨드의 50%로 계산. 가격표 이름에 GPU 모델이 없어 부품 번호로 고름 (아래 "Oracle 부품 번호" 참고) |
| Vast.ai | 켜짐 | 인터럽터블(입찰) | 문서상 필요, 없으면 키 없이 시도 | GPU·수량·국가별 최저 입찰가만 저장 |
| Verda (옛 DataCrunch) | 켜짐 | 위치별 스팟 가격 | OAuth 클라이언트 키 | 없으면 키 없이 한 번 시도 |
| Runpod | 켜짐 | 커뮤니티·시큐어 온디맨드 | API 키 | 스팟 Pod는 종료됨. 화면에서 '온디맨드 포함'을 켤 때만 보임. 키가 없으면 건너뜀 |
| Shadeform | 켜짐 | 중개 API의 `rental_type: spot` 항목 (재고 있는 지역만) | API 키(무료 가입) | 여러 GPU 클라우드의 스팟을 한 번에 봄. 지역 칸에 실제 클라우드 이름이 붙음. 지역별 가격 단위가 문서에 없어 상위 가격과 같은 센트로 계산 |
| Hyperstack | 켜짐 | 가격표의 `-spot` GPU 항목 | API 키 | GPU 1개당 고정 할인 요금. 재고는 따로 확인 필요 |
| SaladCloud | 켜짐 | GPU 등급별 batch 우선순위 요금 | API 키 + 조직 이름 | 개인 PC를 묶은 분산 GPU라 모든 노드가 끊길 수 있음. high 요금을 비교값으로 표시. vCPU·메모리 별도 |
| Novita | 켜짐 | GPU 상품의 `pricing.spot` | API 키 | 가격 단위가 문서에 없어 `precision` 자릿수로 나눠 계산하고, 상식 범위를 벗어나면 버리고 상태에 표시 |
| Beam | 켜짐 | 가격 페이지(`https://www.beam.cloud/pricing.md`)의 스팟 표 | 없음 | 가격 API가 문서에 없어 공개 Markdown 표를 읽음. `from` 가격(지금 재고 중 최저가)만 넣고 `last` 가격(마지막 재고 시점)은 지금 빌릴 수 없어 뺌. vCPU·메모리 포함. 페이지 형식이 바뀌어 표를 못 읽으면 "실패"로 표시되고 이전 가격은 그대로 남음 |
| AWS | 꺼짐 | EC2 스팟 (리전·AZ별 최저) | IAM 키 | 켜려면 `PROVIDERS`에 `aws` 추가. 크레딧이 있어 실제 부담이 가장 낮아질 때 쓸 만함 |
| Google Cloud | 꺼짐 | Spot GPU 단가 | API 키(무료) | 켜려면 `gcp` 추가. GPU 가격만이라 vCPU·메모리 요금은 따로 붙음 |
| Alibaba Cloud | 꺼짐 | ECS GPU 인스턴스 스팟 가격 (존별 최신가 중 최저) | AccessKey | 켜려면 `alibaba` 추가. 인스턴스 타입마다 호출하므로 `src/providers/alibaba.js` 표의 GPU 타입만 조회 (T4·V100·A10). 통화는 계정 기준 |
| Tencent Cloud | 꺼짐 | CVM GPU 인스턴스 스팟 가격 | SecretId/Key | 켜려면 `tencent` 추가. 리전당 2번 호출. 표에 있는 GPU 계열만 (GN7 T4, GN8 P40, GN10X V100, GT4 A100, GNV4 A10). 통화는 계정 기준 |

키가 없는 공급자는 "건너뜀", 전부 실패하면 "실패"로 표시되고 이전 가격은 지우지 않습니다.
끈 공급자는 대시보드에 나오지 않습니다. 켰다가 끈 공급자의 마지막 값은 남아 있으니, 지우려면 아래 "공급자 기록 지우기"를 보세요.

### 조사했지만 넣지 않은 곳 (2026-12-11 기준)

스팟·중단형 가격을 API나 공개 가격 페이지로 읽을 수 있는 곳만 넣었습니다.

| 곳 | 뺀 이유 |
|---|---|
| Lambda, Paperspace, FluidStack, Scaleway, OVHcloud, Genesis Cloud, Jarvislabs | 스팟 GPU 상품을 찾지 못함 |
| 네이버클라우드, KT클라우드, NHN클라우드 | 스팟 GPU 상품을 찾지 못함 |
| TensorDock | 스팟이 베타이고 입찰가를 읽는 API가 문서에 없음 (호스트 목록 API는 온디맨드 가격만) |
| Nebius | 스팟 가격이 15분마다 바뀌지만 콘솔에서만 보이고 읽는 API가 문서에 없음 |
| DigitalOcean | 스팟 GPU Droplet이 공개 미리보기이고 가격은 콘솔에서만 확인하도록 안내됨 |
| UpCloud | L40S·B200 스팟이 있으나 가격 API 문서에 스팟 항목이 없음 |
| Gcore | 스팟 베어메탈 GPU 목록 API에 가격 필드가 없음 |
| Crusoe | 스팟은 영업팀을 통해서만 제공 |
| CoreWeave | 공개된 스팟 가격 API가 없음 |
| Prime Intellect | 가용성 API에 스팟 여부 표시만 있고 스팟 가격 필드는 없음 |
| SF Compute | 정해진 기간을 사고파는 시장이라 중단형 스팟과 성격이 다름 |
| Akash | 입찰형 임대 시장이고 중단형 요금이 아님. 공개 API에 가격 필드가 문서화돼 있지 않음 |
| Spheron | 스팟이 있으나 가격을 읽는 API가 문서에 없음 |

이 중 API가 생기면 `src/providers/`에 같은 모양의 파일을 하나 추가하고 `collector/collect.mjs`의 목록에 한 줄 넣으면 됩니다.

### Oracle 부품 번호

OCI 공개 가격표 API의 GPU 항목 이름에는 GPU 모델이 없습니다. 그래서 `src/providers/oracle.js`는 이름 대신 부품 번호로 고릅니다.

| 부품 번호 | 가격표 이름 | GPU (셰이프) | 온디맨드 (2026-12 가격표 기준) |
| --- | --- | --- | --- |
| B88518 | Compute - GPU Standard - X7 | P100 (VM.GPU2) | $1.275/GPU·시간 |
| B89734 | GPU Standard - V2 | V100 (VM.GPU3) | $2.95/GPU·시간 |

근거: OCI의 선점형 GPU는 VM.GPU2(P100)와 VM.GPU3(V100)뿐이고, Oracle이 GTC 2019에서 발표한 가격표(S91026)에 P100은 "GPU" $1.275/GPU·시간, V100은 "GPU V2"로 나옵니다. X7 항목의 $1.275가 P100 가격과 같고, V2는 V100 세대의 이름입니다. Oracle이 부품 번호를 바꾸면 수집이 "실패"로 표시되니 이 표를 고치면 됩니다.

## 1. Cloudflare 배포 (한 번만)

필요한 것: Cloudflare 계정, 아무 PC의 Node.js 20 이상 (서버에서 해도 됩니다).

```bash
cd spot-gpu-dashboard
npm install
npx wrangler login                     # 브라우저에서 Cloudflare 로그인
npx wrangler d1 create spot_gpu        # 출력된 database_id를 wrangler.jsonc에 붙여 넣기
npm run db:init:remote                 # 테이블 만들기
npm run deploy                         # 주소가 나옵니다: https://spot-gpu-dashboard.<계정이름>.workers.dev
openssl rand -hex 32                   # ingest용 비밀값 하나 만들기 (복사해 두기)
npx wrangler secret put INGEST_TOKEN   # 위 값을 붙여 넣기
```

이것만 하면 무료 플랜으로 충분합니다. Cron Trigger를 쓰지 않으므로 계정의 cron 한도(무료 5개)도 쓰지 않습니다.

## 2. 서버 설정 (Linux)

필요한 것: **Node.js 20.6 이상** (`--env-file` 옵션 때문. 22 LTS 권장), `flock`(util-linux, 대부분 기본 설치).

```bash
# 예: /opt 아래에 둘 때
sudo mkdir -p /opt/spot-gpu-dashboard && sudo chown "$USER" /opt/spot-gpu-dashboard
# 이 폴더의 파일을 복사한 뒤
cd /opt/spot-gpu-dashboard
npm install --omit=dev                 # 수집기에 필요한 건 aws4fetch 하나 (AWS를 끄면 이것도 안 씀)
cp collector/.env.example collector/.env
chmod 600 collector/.env
nano collector/.env                    # INGEST_URL, INGEST_TOKEN, PROVIDERS, 키 채우기
```

한 번 돌려 보기:

```bash
npm run collect:dry                    # 받기만 하고 보내지 않음 (DRY_RUN=1). collector/.env가 있으면 그 키를 읽고, 없어도 돎
npm run collect                        # 실제로 보내기 → 대시보드에서 확인
```

출력 예: `2026-12-11T10:44:00Z azure:NC  ok   212개 1830ms`. 실패가 하나라도 있으면 종료 코드 1입니다.

cron 등록 (`crontab -e`):

```cron
7 * * * * cd /opt/spot-gpu-dashboard && flock -n /tmp/spot-gpu.lock /usr/bin/node --env-file=collector/.env collector/collect.mjs >> /var/log/spot-gpu-collector.log 2>&1
```

- `node` 경로는 `which node`로 확인해 바꾸세요 (nvm을 쓰면 `~/.nvm/versions/node/v22.x/bin/node`).
- 로그 파일에 쓰기 권한이 없으면 `$HOME/spot-gpu-collector.log`처럼 바꾸세요.
- `flock -n`은 이전 실행이 아직 안 끝났으면 이번 회차를 건너뜁니다.
- cron 시간은 서버 시간대를 따릅니다. 매시 7분이면 어느 시간대든 같습니다.

`collector/.env` 항목:

| 이름 | 필수 | 설명 |
|---|---|---|
| `INGEST_URL` | 예 | Worker 주소 (`https://spot-gpu-dashboard.<계정이름>.workers.dev`) |
| `INGEST_TOKEN` | 예 | `wrangler secret put INGEST_TOKEN`에 넣은 값과 같은 값 |
| `PROVIDERS` | 아니요 | 기본 `azure,oracle,vast,verda,runpod`. 가능: `aws`, `azure`(또는 `azure:NC` 등), `gcp`, `oracle`, `vast`, `verda`, `runpod` |
| `RUNPOD_API_KEY`, `VAST_API_KEY`, `VERDA_CLIENT_ID`, `VERDA_CLIENT_SECRET`, `SHADEFORM_API_KEY`, `HYPERSTACK_API_KEY`, `SALAD_API_KEY`, `SALAD_ORGANIZATION`, `NOVITA_API_KEY` | 아니요 | 공급자 키 (없으면 그 공급자만 건너뜀) |
| `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_REGIONS` | AWS를 켤 때 | 리전은 쉼표로 구분 |
| `GCP_API_KEY` | GCP를 켤 때 | |
| `ALIBABA_ACCESS_KEY_ID`, `ALIBABA_ACCESS_KEY_SECRET`, `ALIBABA_REGIONS` | 알리바바를 켤 때 | |
| `TENCENT_SECRET_ID`, `TENCENT_SECRET_KEY`, `TENCENT_REGIONS` | 텐센트를 켤 때 | |
| `AZURE_MAX_PAGES` | 아니요 | Azure 계열당 최대 페이지 (기본 45) |
| `HISTORY_DAYS` | 아니요 | 추이 보관 일수 (기본 90). 매 회차 마지막에 오래된 기록을 지움 |

## 만들 API 키

- **Runpod / Vast.ai / Verda / Shadeform / Hyperstack / Novita**: 각 콘솔의 API 키 (Verda는 클라이언트 ID·시크릿). 읽기 전용 권한이 있으면 그걸로.
- **SaladCloud**: 포털의 API 키와 조직 이름 (포털 주소에 보이는 소문자 이름).
- **Alibaba Cloud (켤 때만)**: RAM 사용자를 만들고 ECS 읽기 전용 권한(최소 `ecs:DescribeSpotPriceHistory`)만 준 뒤 AccessKey 발급.
- **Tencent Cloud (켤 때만)**: CAM 하위 사용자에게 CVM 읽기 전용 권한(최소 `cvm:DescribeZoneInstanceConfigInfos`)만 주고 API 키 발급.
- **AWS (켤 때만)**: IAM 사용자 하나를 만들고 `aws-iam-policy.json`의 정책(`ec2:DescribeSpotPriceHistory` 하나만)을 붙인 뒤 액세스 키 발급. 이 API 호출은 요금이 없습니다.
- **Google Cloud (켤 때만)**: 프로젝트에서 Cloud Billing API를 켜고 API 키를 만든 뒤, 키 제한을 Cloud Billing API로만 설정.
- **INGEST_TOKEN**: 외부 서비스 키가 아니라 직접 만드는 임의 문자열 (`openssl rand -hex 32`).

## 무료 플랜 사용량

- Worker 요청: 수집 시간당 공급자 수만큼(기본 11회) + 대시보드 조회. 하루 10만 요청 한도에 한참 못 미칩니다.
- D1 쓰기: 시간당 스냅샷 11행 + 추이 수백 행. 무료 한도(하루 10만 행) 안입니다. 저장 용량은 90일 보관 기준 수십 MB 수준입니다.
- ingest 한 번의 본문 상한은 8MB로 두었습니다.

## 공급자 기록 지우기

끈 공급자의 마지막 값을 화면에서 없애려면:

```bash
npx wrangler d1 execute spot_gpu --remote --command "DELETE FROM snapshots WHERE provider = 'gcp'"
```

## 로컬에서 해 보기

```bash
npm test                                         # 파서·수집기·ingest 테스트
npm run db:init:local
cp .dev.vars.example .dev.vars                   # INGEST_TOKEN=아무값
npm run dev                                      # http://localhost:8787
# 다른 터미널에서
INGEST_URL=http://localhost:8787 INGEST_TOKEN=아무값 node collector/collect.mjs
# 예시 데이터로 화면만 볼 때
node scripts/make-demo.mjs sql > /tmp/seed.sql && npx wrangler d1 execute spot_gpu --local --file /tmp/seed.sql
```

로컬 D1을 쓸 때는 `wrangler.jsonc`의 `database_id`가 비어 있으면 안 되니 임시로 아무 UUID를 넣어도 됩니다.

## 새 GPU·인스턴스 추가

인스턴스 → GPU 사양 표는 `src/gpu.js`에 있습니다. AWS나 Azure에 새 GPU 인스턴스가 나오면 그 표에 한 줄 추가하세요. 표에 없는 인스턴스는 수집에서 빠집니다.

## 파일

```
collector/collect.mjs     서버에서 도는 수집기
collector/.env.example    서버 설정 예시
src/index.js              Worker (ingest + API + 정적 파일)
src/store.js              요약 계산, D1 저장
src/providers/*.js        클라우드별 수집·정규화 (sign.js: 알리바바·텐센트 서명, Node 내장 crypto만 사용)
src/gpu.js, src/offer.js  GPU 이름·사양 정규화, 공통 형식
migrations/0001_init.sql  D1 테이블
public/                   대시보드
test/                     테스트 (fixtures는 문서 형식대로 만든 예시)
```
