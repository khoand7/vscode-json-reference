# Specification: `vscode-json-reference`

> **Trạng thái:** Draft v0.1 — Đang chờ review  
> **Tham chiếu kiến trúc:** [`vscode-uuid-reference`](https://github.com/khoand7/vscode-uuid-reference)  
> **Repository:** [`khoand7/vscode-json-reference`](https://github.com/khoand7/vscode-json-reference)

---

## 1. Tổng quan & Bài toán

Khi làm việc với các file JSON/JSONC (API payload, test fixtures, config hệ thống, game data, database export…), developer thường xuyên gặp các giá trị enum khó nhớ như số nguyên (`"status": 3`, `"role": 1`, `"flags": [2, 4]`) hoặc mã ngắn (`"type": "TX_02"`).

- JSON chuẩn **không cho phép comment**.
- JSON Schema chuẩn có thể mô tả `enum`, nhưng viết schema rất rườm rà và VS Code **chỉ hiện khi hover/autocomplete**, không hiện trực tiếp inline khi đọc lướt file.

**`vscode-json-reference`** kế thừa triết lý tối giản, nhẹ và mượt của `vscode-uuid-reference`: cho phép người dùng định nghĩa từ điển enum (project scope hoặc global scope) và ánh xạ JSON path → enum một cách thuận tiện, từ đó hiển thị nghĩa của các giá trị enum **ngay inline** trong VS Code mà không làm thay đổi nội dung file JSON gốc.

---

## 2. Phân tích thị trường hiện tại (Market Analysis)

### 2.1. Hiện trạng trên VS Code Marketplace

| Nhóm công cụ | Đại diện tiêu biểu | Cách hoạt động | Khoảng trống (Gap) |
| --- | --- | --- | --- |
| **Built-in VS Code JSON Schema** | VS Code JSON Language Features, *Nifty JSON Schema* | Dùng `enum`, `enumDescriptions`, `oneOf`/`const` trong JSON Schema | Chỉ hiện trên Hover & Autocomplete, **không có inline annotation**. Chi phí viết & bảo trì JSON Schema cao cho data/fixture/config nội bộ. |
| **JSON External Comments** | *JSON Comments Companion*, *JSON Meta Comment*, *JSON Commenter* | Lưu comment tĩnh theo từng file/key ở file phụ (`.meta.json`…) | Comment gắn cố định vào **key** hoặc vị trí, không có khái niệm **reusable enum dictionary** tự động giải nghĩa theo **giá trị (value)**. |
| **Visual JSON Editors** | *YAML/JSON Table Editor*, *Contract Designer JSON Editor* | Mở JSON dưới dạng bảng/form dựa trên schema | Thay đổi hoàn toàn workflow edit text; nặng khi chỉ cần đọc nhanh payload/config. |
| **Code Inlay Hints / Lookup** | *Inline Parameters*, *vscode-uuid-reference*, *error-code-lookup* | Inlay hints cho code (TS/Go/Python) hoặc lookup theo pattern cố định (UUID/Error code) | Không hiểu ngữ cảnh **JSON path** (vì số `1` ở field `status` khác nghĩa hoàn toàn với số `1` ở field `role`). |

### 2.2. Đánh giá cơ hội thị trường
- **Vị thế:** Gần như **chưa có đối thủ trực tiếp** chuyên giải quyết bài toán *"User-defined Enum Dictionary + JSON Path Mapping → Inline Value Annotations"* trên VS Code Marketplace.
- **Nhóm người dùng mục tiêu:**
  1. **Backend / Fullstack / QA Engineer:** Hay đọc JSON API response, webhook payload, mock data, DB seed chứa numeric status/type codes.
  2. **Game Developer (Unity, Unreal, Godot, Cocos…):** Quản lý nhiều file JSON config chứa `itemType`, `rarity`, `skillEffect`, `elementId`…
  3. **Enterprise / Legacy Systems Developer:** Hệ thống dùng nhiều mã nghiệp vụ ngắn (ngân hàng, bảo hiểm, ERP, logistics).
  4. **Người dùng hiện tại của `vscode-uuid-reference`:** Có thể cross-promote tự nhiên trong cùng hệ sinh thái `khoand7`.
- **Quy mô thị trường:** Thị trường ngách (niche) nhưng **rộng hơn `vscode-uuid-reference`** vì enum số/chuỗi trong JSON phổ biến hơn UUID thuần túy. Yếu tố quyết định adoption là **tốc độ setup (onboarding < 30 giây)** và **demo GIF trực quan**.

---

## 3. Phân tích Ưu & Nhược điểm

### 3.1. Ưu điểm (Strengths)
1. **Đọc hiểu JSON tức thì:** Không cần tra tài liệu/codebase hay rê chuột từng dòng; nhìn qua file JSON là hiểu ngay ý nghĩa của mọi magic number/code.
2. **Không phá vỡ cú pháp JSON:** Annotation chỉ là lớp hiển thị ảo (VS Code Decoration), file JSON giữ nguyên 100% hợp lệ.
3. **Nhẹ hơn JSON Schema nhiều lần:** Khai báo một enum chỉ cần một object `"value": "meaning"` đơn giản trong `.jsonreference`.
4. **Hỗ trợ cả Project & Global scope:** Dùng chung bộ enum theo team qua Git (`.jsonreference` trong repo) hoặc lưu các enum cá nhân/dùng chung nhiều dự án (global scope).
5. **Tái sử dụng kiến trúc đã kiểm chứng từ `vscode-uuid-reference`:** 3-layer file watcher, incremental `mtime`/SHA-256 cache, viewport-only debounced inline decorator, pure-Node test suite và CI Trusted Publishing (VS Code Marketplace + Open VSX).

### 3.2. Nhược điểm & Thách thức kỹ thuật (Weaknesses & Risks)

| Thách thức | Mức độ | Hướng giải quyết đề xuất |
| --- | --- | --- |
| **Cold-start friction:** Khác với UUID (tự nhận diện qua regex), enum trong JSON đòi hỏi user phải khai báo mapping `path -> enum`. Nếu cấu hình rườm rà, user sẽ ngại dùng. | **Cao** | Cung cấp lệnh **1-click "Bind Path to Enum…"** (chuột phải / Code Action tại con trỏ) tự sinh JSON path + gợi ý wildcard `[*]` và `$..key`. |
| **JSON đang gõ dở (Invalid syntax):** Khi user đang chỉnh sửa, `JSON.parse` sẽ lỗi làm mất toàn bộ inline hints. | **Cao** | Dùng fault-tolerant JSONC parser (`jsonc-parser` của Microsoft, ~15KB, không phụ thuộc nặng) để vẫn lấy được AST/path khi file có lỗi cú pháp cục bộ. |
| **Hiệu năng trên file JSON lớn (5MB+):** Parse AST mỗi lần gõ phím có thể gây giật editor. | **Trung bình** | Cache AST theo `document.version`, debounce typing (250ms) & scroll (100ms), giới hạn file size tối đa (mặc định 5MB), và chỉ render cho `visibleRanges` + buffer. |
| **Rối mắt (Visual clutter):** Dòng JSON compact/minified có quá nhiều enum khiến phần chú thích dài lê thê. | **Trung bình** | Áp dụng `maxPerLine` (mặc định 3 hoặc 5), `maxLength` mỗi mục, bỏ qua dòng > 2000 ký tự, và có phím tắt/command toggle nhanh. |
| **Độ chồng lấn với JSON Schema:** Team đã có sẵn JSON Schema có thể không muốn định nghĩa lại enum. | **Thấp (Cơ hội)** | Ở Phase 2, hỗ trợ import/đọc trực tiếp `enum` + `enumDescriptions` từ file JSON Schema hoặc TypeScript enum. |

---

## 4. Yêu cầu chức năng (Functional Specification)

### 4.1. Định dạng hiển thị Inline (Inline Annotation)

Hiển thị dạng chữ mờ (italic, màu `editorCodeLens.foreground`) ở cuối dòng — tương tự `vscode-uuid-reference`:

- **1 enum trên 1 dòng:**
  ```json
  "status": 1,                                 // "1": "Pending Payment"
  ```
- **Nhiều enum trên cùng 1 dòng** (ví dụ object viết gọn hoặc mảng giá trị enum):
  ```json
  { "status": 1, "role": "ADM" },              // "1": "Pending Payment" // "ADM": "Administrator"
  "permissions": [1, 2],                       // "1": "Read" // "2": "Write"
  ```
- **Quy tắc hiển thị chi tiết:**
  - Thứ tự xuất hiện trên annotation trùng với thứ tự từ trái sang phải trên dòng.
  - Định dạng mặc định mỗi mục: `// "<rawValue>": "<meaning>"` (hoặc có thể tùy chỉnh template qua setting, ví dụ `inline.itemFormat` mặc định `"// \"{value}\": \"{meaning}\""` và `inline.separator` mặc định `" "`).
  - Nếu cùng 1 giá trị + cùng 1 enum lặp lại trên cùng 1 dòng → có thể khử trùng lặp (configurable `deduplicateOnLine: true`).
  - Nếu 1 dòng có nhiều hơn `maxPerLine` (mặc định `4`) enum → hiển thị `(+N more)` ở cuối.
  - Nếu giá trị trong JSON khớp path đã map nhưng **không có trong từ điển enum** → mặc định bỏ qua (hoặc tùy chọn hiện `// "<val>": <unknown>` / warning ở chế độ strict).
  - **Không annotate chính file cấu hình** (`.jsonreference`, các file enum definition được `$ref`).

> **Ghi chú thiết kế (End-of-Line vs Inlay Hints):**  
> - **v1.0 (Mặc định):** End-of-line `TextEditorDecorationType` (`isWholeLine: true`, `after`), khớp chính xác format `// "enum1": "mean1" // "enum2": "mean2"` và không làm xê dịch cột code khi đọc.  
> - **v2.0 (Tùy chọn):** Có thể bổ sung mode `inlayHints` (dùng `vscode.InlayHintsProvider`) để hiện nhãn nhỏ ngay cạnh từng giá trị nếu user thích phong cách TypeScript/Rust inlay hints.

---

### 4.2. File cấu hình `.jsonreference` & Scope

#### A. Hai cấp độ Scope
1. **Project Scope:**
   - Mặc định tìm file `.jsonreference` tại thư mục gốc workspace (có thể đổi đường dẫn qua setting `jsonReference.configFile`, hỗ trợ cả `.vscode/json-reference.json`).
   - Hỗ trợ cú pháp **JSONC** (cho phép comment `//`, `/* */` và trailing comma).
   - Có thể commit lên Git để cả team dùng chung.
2. **Global Scope:**
   - Mặc định đọc từ `~/.jsonreference` (cấu hình qua `jsonReference.globalConfigFile`) **và/hoặc** khai báo trực tiếp trong VS Code User Settings (`jsonReference.globalEnums`, `jsonReference.globalMappings`).
   - Phù hợp cho các enum dùng chung xuyên suốt nhiều project (HTTP status, country code, currency, mã nội bộ công ty…).
3. **Thứ tự ưu tiên (Precedence):**
   - **Project Scope > Global Scope.**
   - Nếu trùng tên enum: Project enum được merge/ghi đè lên Global enum (theo từng key hoặc toàn bộ).
   - Nếu nhiều mapping rule cùng khớp 1 `(file, jsonPath)`: rule có độ đặc hiệu cao hơn (project trước global, fileMatch cụ thể trước wildcard, exact path trước recursive `$..`) sẽ thắng.

#### B. Cấu trúc file `.jsonreference`

```jsonc
{
  // Khai báo các enum dùng chung
  "enums": {
    // Dạng 1: Key-Value trực tiếp (đơn giản nhất)
    "OrderStatus": {
      "0": "Draft",
      "1": "Pending Payment",
      "2": "Paid",
      "3": "Cancelled"
    },

    // Dạng 2: Tham chiếu tới file JSON ngoài (tái sử dụng cơ chế từ vscode-uuid-reference)
    "ErrorCode": {
      "$ref": "./docs/error-codes.json",
      "keyField": "code",         // optional: auto-detect nếu là direct map
      "labelField": "message"     // optional
    },

    // Dạng 3: Enum kèm metadata (mô tả mở rộng cho Hover)
    "UserRole": {
      "ADMIN": { "label": "Administrator", "description": "Full access to all resources" },
      "USER":  { "label": "Standard User" }
    }
  },

  // Ánh xạ File + JSON Path -> Enum
  "mappings": [
    {
      // Glob pattern khớp đường dẫn tương đối từ workspace root (mặc định "**/*" nếu bỏ qua)
      "fileMatch": ["data/orders/**/*.json", "fixtures/order-*.json"],
      "paths": {
        "$.status": "OrderStatus",
        "$.items[*].status": "OrderStatus",
        "$.permissions[*]": "Permission",
        "$.createdBy.role": "UserRole"
      }
    },
    {
      // Mapping gọn cho mọi file JSON trong project
      "fileMatch": ["**/*.json", "**/*.jsonc"],
      "paths": {
        "$..errorCode": "ErrorCode",
        "$..orderStatus": "OrderStatus"
      }
    }
  ]
}
```

#### C. Cú pháp JSON Path hỗ trợ (Đơn giản, dễ nhớ)

Thay vì bắt người dùng học toàn bộ chuẩn JSONPath phức tạp, extension hỗ trợ tập con trực quan, đủ bao phủ 99% trường hợp thực tế:

| Cú pháp Path | Ý nghĩa | Ví dụ khớp |
| --- | --- | --- |
| `$.status` (hoặc `status`) | Khớp chính xác đường dẫn từ root | `{ "status": 1 }` |
| `$.orders[*].status` | Wildcard cho mọi phần tử mảng | `orders[0].status`, `orders[5].status` |
| `$.map.*.status` | Wildcard cho mọi key object ở đúng 1 cấp | `map.vn.status`, `map.us.status` |
| `$..status` | Khớp key `status` ở **bất kỳ độ sâu nào** | `$.status`, `$.a.b[0].status` |
| `$.permissions[*]` | Khớp từng phần tử bên trong mảng | `"permissions": [1, 2, 3]` |
| `$.items[*].$key` *(Phase 2)* | Khớp chính **tên key** của object (khi key là mã enum) | `"byStatus": { "1": {...}, "2": {...} }` |

---

### 4.3. Trải nghiệm định nghĩa Path → Enum thuận tiện (Ergonomic UX)

Để giải quyết triệt để rào cản cấu hình ban đầu, extension cung cấp các luồng thao tác nhanh ngay trong editor:

1. **Bind Path to Enum at Cursor** *(Chuột phải / Quick Fix `Cmd+.` / Command Palette)*:
   - Đặt con trỏ vào bất kỳ giá trị nào trong file JSON (ví dụ số `1` tại `orders[2].status`).
   - Extension phân tích AST tại vị trí con trỏ và đề xuất danh sách path thông minh qua QuickPick:
     1. `$.orders[*].status` *(Recommended — áp dụng cho mọi phần tử mảng)*
     2. `$..status` *(Mọi field tên `status` ở bất kỳ độ sâu nào)*
     3. `$.orders[2].status` *(Chính xác vị trí hiện tại)*
   - Bước 2: Chọn phạm vi file (`fileMatch`):
     1. File hiện tại (vd: `data/orders/sample.json`)
     2. Mọi file trong thư mục hiện tại (vd: `data/orders/*.json`)
     3. Mọi file JSON trong project (`**/*.json`)
   - Bước 3: Chọn enum đã có trong danh sách, **hoặc** chọn `+ Create new enum…` để tạo mới ngay.
   - Extension tự động cập nhật `.jsonreference` (giữ nguyên comment JSONC) và hiển thị inline ngay lập tức.

2. **Add Value to Enum** *(Quick Fix / Command)*:
   - Khi con trỏ nằm trên một giá trị thuộc path đã map enum nhưng chưa có trong từ điển → hiện gợi ý thêm `"<value>": "<meaning>"` vào `.jsonreference`.

3. **Copy JSON Path**:
   - Chuột phải tại bất kỳ node JSON nào → copy path (`$.orders[*].status` hoặc `$.orders[2].status`) vào clipboard.

4. **JSON Schema hỗ trợ soạn thảo `.jsonreference`**:
   - Đăng ký `jsonValidation` trong `package.json` cho file `.jsonreference` → người dùng được autocomplete cấu trúc file và cảnh báo lỗi cú pháp ngay khi gõ.

---

### 4.4. Tính năng bổ trợ (Hover, Autocomplete, Commands)

#### MVP (v0.1 – v0.2)
- **Inline Annotations:** Hiển thị `// "enum1": "mean1" // "enum2": "mean2"` cuối dòng.
- **Hover Provider:** Di chuột lên giá trị enum để xem:
  - Tên Enum (`OrderStatus`)
  - Giá trị & Ý nghĩa đầy đủ (không bị cắt ngắn)
  - Path khớp (`$.orders[*].status`) & nguồn định nghĩa (Project / Global)
  - Nút click **"Open Definition"** nhảy thẳng tới dòng khai báo trong `.jsonreference`.
- **Status Bar Indicator:** Hiện số lượng enum đã load / trạng thái bật-tắt inline; click để mở Quick Menu.
- **Auto-reload (3-layer watcher):** Sửa `.jsonreference` hoặc file `$ref` → cập nhật inline ngay lập tức.
- **Commands:**
  - `JSON Reference: Bind Current Path to Enum…`
  - `JSON Reference: Copy JSON Path`
  - `JSON Reference: Toggle Inline Descriptions`
  - `JSON Reference: Open Project Config (.jsonreference)`
  - `JSON Reference: Open Global Config`
  - `JSON Reference: Browse All Enums`
  - `JSON Reference: Reload Configuration`

#### Phase 2 (v0.3+)
- **Enum Autocomplete (`CompletionItemProvider`):** Khi gõ giá trị tại path đã map enum, gợi ý tất cả giá trị hợp lệ kèm mô tả.
- **Unknown Value Diagnostics (tùy chọn):** Gạch chân vàng (warning) nếu giá trị không thuộc enum đã định nghĩa + Quick Fix thêm vào enum.
- **Import từ nguồn có sẵn:** Hỗ trợ import/đọc enum từ file TypeScript (`enum Foo {}`), OpenAPI/JSON Schema (`enum` + `enumDescriptions`), hoặc file CSV.
- **Bitmask / Flag Enums:** Hỗ trợ giải nghĩa cờ bitmask (vd: `5` → `READ | EXEC`).
- **Inlay Hints Mode:** Tùy chọn hiển thị nhãn ngay sát từng giá trị thay vì cuối dòng.
- **Multi-root / Nested `.jsonreference`:** Hỗ trợ nhiều workspace folder hoặc `.jsonreference` đặt riêng theo từng thư mục con.

---

## 5. Kiến trúc kỹ thuật đề xuất

Tổ chức theo mô hình **Pure Core Modules + Thin VS Code Adapter** giống `vscode-uuid-reference` để toàn bộ logic cốt lõi có thể unit-test nhanh bằng pure Node.

```text
src/
├── jsonAst.ts         # Parse JSON/JSONC (dùng jsonc-parser), trích xuất node + path + range (pure)
├── pathMatcher.ts     # Compile & match JSON path patterns ($.a.b, [*], *, $..key) + glob fileMatch (pure)
├── enumRegistry.ts    # Merge Project + Global enums, load external $ref files (pure)
├── annotate.ts        # Gom các enum khớp trên từng dòng -> chuỗi `// "e1": "m1" // "e2": "m2"` (pure)
├── config.ts          # Đọc settings, resolve .jsonreference (project & global), path utils
├── configEditor.ts    # Cập nhật .jsonreference giữ nguyên format/comment khi user dùng Bind Path
├── sourceCache.ts     # Cache mtime/size + SHA-256 cho file config & $ref (tái sử dụng từ uuid-ref)
├── watcher.ts         # 3-layer file watcher (tái sử dụng từ uuid-ref)
├── inline.ts          # Viewport-only debounced inline decorator (tái sử dụng & mở rộng từ uuid-ref)
├── hover.ts           # Hover provider cho giá trị enum
└── extension.ts       # Entrypoint: kích hoạt, đăng ký commands, context menu, providers
schemas/
└── jsonreference.schema.json   # JSON Schema cho file .jsonreference
scripts/
├── test-core.js       # Unit tests thuần Node cho AST, pathMatcher, enumRegistry, annotate
└── smoke-activate.js  # Smoke tests kích hoạt extension với mock vscode API
```

### 5.1. Dependency & Performance Budget
- **Runtime dependency duy nhất:** `jsonc-parser` (thư viện chính chủ của Microsoft cho VS Code, cực nhẹ, fault-tolerant khi JSON đang gõ dở, và hỗ trợ sửa JSONC giữ nguyên comment cho tính năng *Bind Path*).
- **Activation Events:** `onLanguage:json`, `onLanguage:jsonc` (chỉ kích hoạt khi user mở file JSON/JSONC, không tốn tài nguyên khi không dùng).
- **Giới hạn an toàn:**
  - `maxFileSizeKb`: mặc định `5120` (5 MB) — bỏ qua file quá lớn để tránh treo UI.
  - `MAX_ANNOTATED_LINE_LENGTH`: `2000` ký tự — bỏ qua file minified 1 dòng.

### 5.2. Settings đề xuất (`contributes.configuration`)

| Setting | Default | Mô tả |
| --- | --- | --- |
| `jsonReference.configFile` | `.jsonreference` | Đường dẫn file config project scope |
| `jsonReference.globalConfigFile` | `~/.jsonreference` | Đường dẫn file config global scope |
| `jsonReference.inline.enabled` | `true` | Bật/tắt hiển thị inline |
| `jsonReference.inline.itemFormat` | `// "{value}": "{meaning}"` | Định dạng cho mỗi enum hiển thị |
| `jsonReference.inline.separator` | `" "` | Chuỗi ngăn cách khi có nhiều enum trên 1 dòng |
| `jsonReference.inline.maxPerLine` | `4` | Số enum tối đa hiển thị trên 1 dòng |
| `jsonReference.inline.maxLength` | `50` | Độ dài tối đa của mỗi meaning trước khi cắt `…` |
| `jsonReference.hover.enabled` | `true` | Bật/tắt hover tooltip |
| `jsonReference.maxFileSizeKb` | `5120` | Kích thước file JSON tối đa sẽ được parse (KB) |

---

## 6. Câu hỏi cần chốt trước khi code (Open Questions for Review)

1. **Tên file config mặc định:** Chốt dùng `.jsonreference` ở root project (và `~/.jsonreference` cho global), hay muốn ưu tiên `.vscode/json-reference.json` giống `vscode-uuid-reference`? *(Có thể hỗ trợ tự tìm `.jsonreference` trước, fallback sang `.vscode/json-reference.json`.)*
2. **Định dạng khi có nhiều enum trên 1 dòng:**
   - Ví dụ user nêu: `// "enum1": "mean1" // "enum2": "mean2"`
   - Khi giá trị là số (`1`), bạn muốn giữ dấu ngoặc kép (`// "1": "Pending"`) hay giữ nguyên kiểu gốc (`// 1: "Pending"`)? *(Trong spec hiện đề xuất mặc định `// "{value}": "{meaning}"` và cho phép tùy biến qua setting.)*
3. **Phạm vi MVP v0.1:** Bạn muốn bản đầu tiên gồm:
   - Inline annotations + `.jsonreference` (project & global) + `$ref` ngoài + Hover + lệnh `Bind Current Path to Enum…`?
   - Hay muốn đưa luôn **Autocomplete** vào ngay v0.1?
4. **Hỗ trợ định dạng file ngoài JSON:** Trước mắt chỉ tập trung `json` / `jsonc` hay có dự định mở rộng sang `yaml` sau này?
