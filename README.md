# PhenoLens · 表型镜

> 受 NCBI PhenoTagger 启发的轻量医疗文本表型抽取与 HPO 归一化工作台。  
> 零运行时依赖、离线本体、本地分析，打开浏览器即可使用。

**在线使用（GitHub Pages，纯浏览器内运行）**：<https://15556606875.github.io/phenolens/>  
**源码仓库**：<https://github.com/15556606875/phenolens>

![PhenoLens 抽取工作台](<docs/preview-workbench.png>)

## 这是什么

[PhenoTagger](https://github.com/ncbi-nlp/PhenoTagger) 是 NCBI 提出的表型概念识别方法：用 Human Phenotype Ontology（HPO）构建词典，结合深度学习模型识别生物医学文本中的表型，并用 NegBio 处理否定。它的效果很好，但需要 TensorFlow、BERT 权重与较重的运行环境。

**PhenoLens 是一个独立的轻量替代原型**：保留“本体驱动 + 最长匹配 + 语境判定”的核心思路。当前提供两种运行方式：

- **公网静态版（GitHub Pages）**：17k 条 HPO 本体与同一套识别引擎全部在浏览器内加载、执行，不依赖常驻服务器；打开 <https://15556606875.github.io/phenolens/> 即可使用。
- **本地 Node 模式**：一条 `npm start` 启动零依赖 HTTP 服务，接口与静态页面同源，不联网也能分析。

它不包含也不复现原始项目中的 Bioformer / BioBERT / PubMedBERT 模型，更不是官方 PhenoTagger 的网页版。

核心目标是把一段临床文本变成可复核的结构化结果：

1. 找出文本中的表型片段；
2. 判断它是现症、被否定、不确定，还是既往 / 家族史；
3. 归一化到标准 HPO 编号与中英文名称；
4. 提供证据句、匹配来源与可解释的候选，而不是只给一个黑盒标签。

> **重要声明**：本项目仅用于信息抽取研究、方法演示与教学，不构成医疗建议、诊断或治疗方案，不能替代专业人员复核。

## 功能

- **中英文表型抽取**：146 条人工校订的常见临床核心词条、587 条中文别名、530 条英文别名，并合并 HPO 官方英文同义词。
- **最长匹配消歧**：Trie 词典匹配，“热性惊厥”不会被拆成“发热 + 惊厥”，“高热惊厥”不会被拆成“高热 + 惊厥”。
- **语境作用域**：支持中文与英文的否定、不确定、既往史、家族史线索，并以标点、并列、转折和患者指代限制作用范围。
  - 否定：`否认抽搐及意识障碍`、`无发热、咳嗽，有腹泻`、`denies fever, cough, or chills`
  - 不确定：`不除外热性惊厥`、`考虑偏头痛可能`、`发热待查`、`possible fever`
  - 既往 / 家族史：`既往有热性惊厥史`、`高血压病史10年`、`母亲有高血压`、`history of ...`
  - 防误判：`四肢无力伴发热` 不把发热误判为阴性，`无痛性血尿` 仍为阳性，`母亲诉患儿既往有发热` 归为患儿既往史而非家族史
- **HPO 归一化与近似检索**：`高热 → 热性惊厥` 优先级、`白细胞偏高 / 白细包增多 / leukocytoses → 白细胞增多`、`shortness of breath → 呼吸困难`。
- **全量本体浏览器**：保留 HPO「表型异常」子树 **17,271** 条表型，其中 **17,213** 条含官方中文标签；可按中文、英文、别名、近似拼写或 HPO 编号检索。
- **可解释结果**：原文高亮、语境触发词、证据句、中文释义、HPO 英文定义、匹配来源、归一化候选与置信度。
- **导出**：复制完整 JSON，下载 JSON 或带 BOM 的 CSV（可直接用 Excel 打开）。
- **本地历史**：最近 5 次解析文本保存在当前浏览器 `localStorage`，可一键重新解析或清空。
- **桌面优先的界面**：以 1280–1440px 桌面浏览器为主，窗口变窄时自动收为单栏；移动端只保留了基础自适应，不是交付重点。无外部字体、CDN、统计脚本或远程 API。

## 快速开始

### 直接访问公网版

打开 **<https://15556606875.github.io/phenolens/>** 即可，无需安装、无需登录。首次打开需要下载约 6.3 MB 的本体与脚本（托管平台会自动压缩传输），随后由浏览器缓存；文本解析、语境判定与本体检索全部在当前浏览器内完成，不会调用任何后端 API。

### 本地启动（可选）

#### 环境要求

- Node.js **20 或更高版本**（开发与验证环境：Node.js 24）
- 现代浏览器（Chrome / Edge / Firefox / Safari）
- **无需 `npm install`**，项目没有第三方运行时依赖

#### 启动

```powershell
cd E:\项目
npm start
```

终端出现以下信息后，打开 <http://127.0.0.1:5180>：

```text
PhenoLens 已启动：http://127.0.0.1:5180
本体：17271 条 HPO 表型 · 抽取词表：146 条核心术语 · 零外部依赖
```

Windows 用户也可以直接双击 [`start.bat`](<start.bat>)，脚本会启动本地服务并尝试打开默认浏览器。

修改端口（例如 5180 被占用）：

```powershell
# PowerShell
$env:PORT=5181; npm start
```

```bash
# bash / zsh
PORT=5181 npm start
```

本地 Node 服务默认只绑定 `127.0.0.1`。分析请求仅在本机进程中处理，不会发送给任何第三方。页面内容不会访问外网；「方法与来源」中的论文与数据链接需要你主动点击。

### 重新构建公网静态版

```powershell
npm run build:static
```

脚本会生成自包含的 `dist/`：把同一套 `PhenoEngine` 输出为浏览器可加载的 `engine.js`，把 17,271 条 HPO 本体与核心词表复制到 `data/`，并注入静态模式开关 `config.js`。`dist/index.html` 使用相对路径，因此可以直接部署在 GitHub Pages 的项目子路径下，也可原样上传到 Cloudflare Pages、Netlify 或任意静态文件托管。`dist/` 是构建产物，不提交到 `main` 分支；当前公网版通过 `gh-pages` 分支发布。

## 使用指南

### 1. 抽取工作台

1. 在左侧输入或粘贴一段中文 / 英文临床文本，也可以点击“儿科呼吸 / 神经门诊 / English”载入示例，或上传 `.txt` / `.md` 文件（上限 20,000 字符）。
2. 点击「开始解析」（快捷键 `Ctrl + Enter`）。
3. 右侧给出四个语境指标、原文高亮、实体列表和详细归一化依据。点击原文高亮或实体卡片可展开 / 折叠详情。
4. 点击上方语境指标或列表上方筛选标签，可以只查看某一类结果；原文其余高亮会变淡。
5. 顶部的「复制」复制完整 JSON；「导出」可下载 JSON 或 CSV；「JSON 输出」标签在页面内查看完整 JSON。
6. 点击详情里的「在本体中查看」可直接跳到对应 HPO 术语；输入内容不匹配任何核心词条时，程序不会用模糊猜测硬造实体，会提示未召回。

### 2. 本体浏览器

- 支持中文 / 英文标准名、核心词条的临床别名、部分拼写近似与 HPO 编号（如 `HP:0002094`）。
- 例如：
  - `白细胞偏高` → `白细胞增多`（HP:0001974）
  - `白细包增多` → `白细胞增多` 的近似候选
  - `shortness of breath` → `呼吸困难`（HP:0002094）
  - `HP:0002094` → 精确命中
- 搜索分数是**检索匹配度**（标准名 / 别名 / 字面相似程度），不是临床概率，也不是模型置信度。
- 分类分布按顶级 HPO 分支归入首个类别，仅用于浏览导航。

### 3. 方法与来源

「方法与来源」页说明原始 PhenoTagger 的三个关键思想、本原型的四步处理流程、能力边界、数据版本与许可提示，并保留对论文和开源项目的引用。

## 项目结构

```text
E:\项目
├─ server.mjs                     # 本地 Node 模式：静态资源 + JSON API + 安全头
├─ package.json                   # 脚本：start / test / check / build:data / build:static；无运行时依赖
├─ start.bat                      # Windows 双击启动脚本
├─ src/
│  ├─ engine.mjs                  # 文本规范化、Trie、最长匹配、语境、检索与归一化
│  ├─ runtime.mjs                 # 载入本体与核心词表，组装引擎
│  └─ samples.mjs                 # 三个演示病例
├─ public/
│  ├─ index.html                  # 三视图页面结构
│  ├─ styles.css                  # 响应式视觉系统（暖纸色 / 深绿 / 柑橘橙）
│  ├─ app.js                      # 交互、渲染、导出、历史与本体浏览器
│  └─ favicon.svg
├─ data/
│  ├─ ontology.json               # 构建产物：17,271 条表型本体（约 6.1 MB）
│  ├─ core-terms.json             # 人工校订：146 条核心词条、释义与中英文别名
│  └─ sources/
│     ├─ hp_20231009.obo          # 原始英文 OBO（HPO release 2023-10-09）
│     └─ hp-zh.babelon.tsv        # 官方中文标签翻译表
├─ scripts/
│  ├─ build-data.mjs              # 从 OBO + 官方中文表生成 data/ontology.json
│  ├─ build-static.mjs            # 生成浏览器内运行的 dist/ 静态站点
│  └─ check-project.mjs           # 启动前/交付前轻量自检
├─ tests/
│  ├─ engine.test.mjs             # 引擎、语境作用域、归一化与边界测试
│  └─ api.test.mjs                # HTTP API、静态资源、安全与异常测试
├─ dist/                          # npm run build:static 的生成物（ignored；公网发布用）
└─ docs/                          # 项目预览截图
```

## 数据来源与许可

| 内容 | 来源 | 说明 |
| --- | --- | --- |
| 原始方法与代码 | [ncbi-nlp/PhenoTagger](https://github.com/ncbi-nlp/PhenoTagger) | MIT License；本原型参考其“词典 + 语境识别”思想，未复制模型文件 |
| 论文 | [PhenoTagger: A Hybrid Method for Phenotype Concept Recognition using Human Phenotype Ontology](https://doi.org/10.1093/bioinformatics/btab019) | Luo et al., *Bioinformatics* 37(13), 1884–1890, 2021 |
| HPO 本体 | [Human Phenotype Ontology](https://hpo.jax.org/) · `data/sources/hp_20231009.obo` | 数据版本 `hp/releases/2023-10-09`，18,049 条活跃术语；本包保留表型子树 17,271 条；HPO 内容遵循 [HPO License](https://hpo.jax.org/license) |
| 中文标签 | [obophenotype/hpo-translations](https://github.com/obophenotype/hpo-translations) · `babelon/hp-zh.babelon.tsv` | 官方 `OFFICIAL` 翻译，源文件含 18,988 条标签；本包表型子树中 17,213 条有中文名 |
| 核心临床词表与中文释义 | 本原型 `data/core-terms.json` | 人工整理的常见临床说法、简称与通俗释义，仅作检索与教学辅助，应与 HPO 官方英文定义和临床专业判断对照 |

数据文件随项目提供，无需联网即可运行。若修改了 OBO 或中文词表，执行：

```powershell
npm run build:data
```

构建脚本会校验核心词条是否存在于表型子树、是否具备官方中文标签，并输出新的 `data/ontology.json`。原始源数据下载于 2026-12-29。

## 实现说明

### 抽取与最长匹配

- 先把全角英数、各种连字符/引号、大小写与连续空白规范化，同时建立“规范字符 → 原文起止偏移”的映射，保证实体位置可以准确回溯到原文。
- 在合并后的 1,341 个词典模式上构建字符 Trie。中文从每个字符、英文从每个词边界位置开始扫描。
- 同一跨度若来自多个词条，按“人工中文别名 > 人工英文别名 > 展示中文名 > HPO 标准名 > 英文同义词”优先级取主映射，其余保留为候选。
- 有重叠时按“最长跨度优先”接受匹配，避免把复合表型再次拆出子串。
- 语境判定按句子执行，中文否定/不确定作用域在逗号、分号、句末及“但 / 伴 / 同时”等转折或新增成分处终止；`、` 与 `及` 不会打断并列，因此“否认抽搐及意识障碍”“无发热、咳嗽”可以整体否定。
- 既往史与家族史可由前置线索（`既往`、`母亲`、`history of` 等）或后置词（`史`、`病史`、`家族史`）触发。英文否定作用域支持逗号列表，但遇到 `but / however / with` 等转折会终止。
- “无痛性”“无热惊厥”“四肢无力”等词内的“无”不会当作否定线索；“母亲诉患儿……”中出现患者指代时不会误归为家族史。

### 全量本体检索

- 精确查询优先：HPO 编号（含备用编号） → 核心词典别名 / 标准名 → 全量 HPO 英文精确同义词。
- 字面近似：对全量中文和英文标准名使用二元字符 Dice、归一化编辑相似度、词元重合与子串加权；再扫描核心词典别名，支持“说一半”的口语描述和少量错字。
- 最终结果按匹配度与核心常用词排序，最多返回指定条数；同一条目只保留最高分来源。
- 引擎在内存中缓存最近 200 次查询（本地 Node 版在服务进程内，公网静态版在当前浏览器内）；中文查询通常在几十毫秒、英文查询通常在百毫秒量级。

### HTTP API

本地 Node 模式启动后可用以下接口（均返回 JSON，错误统一为 `{ "error": { "code", "message" } }`）；公网静态版不暴露这些接口，而是在浏览器内调用同一引擎：

| 方法与路径 | 说明 |
| --- | --- |
| `GET /api/health` | 引擎状态、版本与统计 |
| `GET /api/meta` | 本体版本、计数、分类计数、演示病例与输入限制 |
| `POST /api/analyze` | 请求体 `{ "text": "..." }`；返回原文、`summary`、`entities` 与运行元数据 |
| `GET /api/search?q=...&limit=12` | 归一化候选检索；`limit` 取 1–20（引擎上限 50） |
| `GET /api/ontology/HP:0001945` | 单条 HPO 术语详情；支持备用编号解析 |

`POST /api/analyze` 示例：

```powershell
$body = @{ text = '发热3天，无咳嗽，不除外热性惊厥。' } | ConvertTo-Json
Invoke-RestMethod -Method Post -Uri 'http://127.0.0.1:5180/api/analyze' `
  -ContentType 'application/json; charset=utf-8' `
  -Body ([Text.Encoding]::UTF8.GetBytes($body))
```

单个实体结果的主要字段：

```json
{
  "id": "T1",
  "text": "发热",
  "start": 0,
  "end": 2,
  "hpoId": "HP:0001945",
  "labelZh": "发热",
  "labelEn": "Fever",
  "category": "全身症状",
  "assertion": "present",
  "assertionLabel": "阳性",
  "context": null,
  "trigger": null,
  "confidence": 0.96,
  "matchType": "curated_zh",
  "matchLabel": "临床常用别名",
  "evidence": { "start": 0, "end": 17, "text": "发热3天，无咳嗽，不除外热性惊厥。" },
  "candidates": [
    { "rank": 1, "hpoId": "HP:0001945", "labelZh": "发热", "labelEn": "Fever", "score": 0.96 }
  ],
  "parents": [
    { "hpoId": "HP:0004370", "labelZh": "体温调节异常", "labelEn": "Abnormality of temperature regulation" }
  ]
}
```

`assertion` 取值：`present`（阳性）、`absent`（阴性）、`uncertain`（不确定）、`historical`（既往或家族史）。当 `context` 为 `family` 时表示家族史。

### 安全与隐私

- **公网静态版（GitHub Pages）**：本体、脚本与识别引擎全部是公开静态资源；输入的医疗文本只在当前浏览器内存中参与解析，不发送到服务器。最近解析记录默认保存在浏览器 `localStorage`，可随时点击侧栏「清空」删除。页面不加载第三方脚本、字体、统计或广告，首次载入仅请求 GitHub Pages 同源的静态文件。
- **本地 Node 模式**：默认仅监听 `127.0.0.1`；分析请求只在内存中处理，不写入数据库或日志。页面通过 `Content-Security-Policy`、`X-Content-Type-Options`、`X-Frame-Options`、`Referrer-Policy` 等响应头收紧权限，并限制 JSON 请求体（96 KB）与文本长度（20,000 字符）。
- 如果自行把 Node 服务暴露到公网，需额外配置 HTTPS、反向代理、访问控制与速率限制，并重新评估适用的隐私和合规要求；本项目默认不提供这样的公网 API 服务。
- 静态资源路径经过解码与目录边界校验，阻止目录穿越；所有用户文本在页面渲染时进行 HTML 转义；CSV 导出对可能被表格软件当作公式的字段加前缀 `'`。
- 即使在浏览器内离线分析，也不要在共用电脑或不受信任的设备上保留真实可识别患者信息；任何自动化输出都应由专业人员复核。

## 测试与自检

```powershell
npm test        # Node 内置测试运行器：引擎 + API，共 18 项测试
npm run check   # 文件完整性、数据计数、示例识别、近似检索自检
```

测试覆盖：

- 词典最长匹配、全角/连字符/零宽字符的偏移正确性；
- 儿科、神经科与英文三个演示病例的完整断言计数与实体映射；
- 22 组否定 / 不确定 / 既往 / 家族史作用域与防误判用例；
- 中文别名、错字、英文短语、HPO 编号与备用编号检索；
- 请求体校验、长度限制、错误 Content-Type、JSON 解析错误、未知 API、静态资源与路径穿越；
- `HEAD`、405、CSP 等 HTTP 行为。

开发时还使用真实 Chrome 在 1440×1000 桌面视口走查了完整流程：初始解析、筛选、原文高亮联动、折叠卡片、JSON 视图、剪贴板复制、JSON / CSV 下载、文件上传、自定义文本、快捷键、切换示例、本体检索与详情、导航与横向溢出检查。对 `npm run build:static` 生成的浏览器内静态版本另行执行了 22 项检查（不调用任何 `/api/`、全套识别与检索可用、隐私文案与静态模式一致）。浏览器走查脚本属于开发临时检查，不随运行时依赖打包。

## 能力边界与注意事项

- **不是完整的 PhenoTagger**：没有深度语义模型，不训练新语料，不承诺论文中的性能。它更接近一个“可解释、可离线的词典 + 规则”临床文本表型原型。
- **核心词表有限**：只识别 `data/core-terms.json` 中 146 条表型及其别名。全量 HPO 术语可用于检索和归一化，但未纳入抽取词典的 1.7 万条术语不会被自动抽取。
- **中文标签与释义**：官方翻译表包含不少长限定词、机械译法或不一致表述，因此抽取层使用人工短名与别名；实体中的 `labelZh`（本体数据中为 `zhDisplay`）是展示用短名，`officialZh`（本体数据中为 `zh`）保留官方中文标签。中文释义为编辑性通俗转述，不替代 HPO 官方英文定义。
- **语境规则不是通用语义理解**：复杂双重否定、反问、跨句指代、非连续并列、后置否定（“发热不明显”）等可能判错；`待查` 只识别紧跟在实体后的情况；家族史依赖常见亲属称谓和 `家族史` 关键词。
- **近义词不是同义词**：例如“头晕”映射到 `Vertigo` 属于常见临床归并，但不等同于所有情境下的严格等价；检索候选和核心词条映射应由领域人员复核。
- **不做疾病归一化**：例如“支气管肺炎”不在 HPO 表型词表中，不会被强行标成某个 HPO 表型；本项目也不映射 ICD / SNOMED CT / OMIM。
- **不做自动缩写学习**：PhenoTagger 的 `abbrRecog` 不在本原型范围内；英文缩写仅在词表显式出现时识别。
- **没有临床验证**：未在真实医院数据或标注语料上评估灵敏度、特异度或校准度；请勿直接用于临床决策或流行病学研究。
- **浏览器兼容性**：使用了原生 ES Modules、CSS 自定义属性与 `fetch`、Clipboard API 等现代 Web 能力；较旧浏览器可能不支持，复制功能已提供 `execCommand` 降级。

## 引用与致谢

如果这个原型帮助你理解或扩展了医疗文本表型识别，请优先阅读并引用原始工作：

> Ling Luo, Shankai Yan, Po-Ting Lai, Daniel Veltri, Andrew Oler, Sandhya Xirasagar, Rajarshi Ghosh, Morgan Similuk, Peter N Robinson, Zhiyong Lu.  
> **PhenoTagger: A Hybrid Method for Phenotype Concept Recognition using Human Phenotype Ontology.**  
> *Bioinformatics*, Volume 37, Issue 13, 1 July 2021, Pages 1884–1890.  
> <https://doi.org/10.1093/bioinformatics/btab019>

感谢 NCBI PhenoTagger、Human Phenotype Ontology Consortium 与 HPO Translations 开源数据的工作。PhenoLens 与其作者、NCBI 或 Monarch Initiative 无隶属关系。

---

若你准备进一步把它用于研究，建议优先升级数据版本、扩充并校验核心词表、为语境规则建立带标注的回归集，然后再考虑用轻量句向量模型补充召回。**请始终让专业人员复核最终结果。**
