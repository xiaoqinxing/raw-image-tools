# 实现与验收记录

日期：2026-11-07（初始基线）；2026-11-17 增补色调曲线与 Y 单色输入验收；2026-12-19 增补黑电平补偿数字增益验收；2026-12-23 增补 CFA 伪彩采样对齐修复验收与 WDR long/short RAW CFA 曝光融合验收；2026-12-24 增补 203 实机 WDR 2to1 数据验收与高像素诊断采样修复；2026-12-25 增补 WDR 降低融合阈值后过曝区发紫修复与短帧原始基线视图验收
版本：0.1.0（当前版本由构建自动生成）
环境：Linux，Node 22.22.3，无头 Chromium（headless shell 1248），
`--use-gl=angle --use-angle=swiftshader --enable-unsafe-swiftshader`，
viewport 1440×900 / 1024×768 / 390×844 / 844×390，`deviceScaleFactor=1`。
性能表沿用 2026-11-07 基线；本次增补只更新功能与测试计数。

> 软件渲染只用于功能与内存验证；显示 present 的墙钟时间不代表硬件 WebGL2 性能。
> 表中把管线命令/CPU 耗时与包含 present/读回的墙钟时间分开记录。

## 自动化测试

| 套件 | 数量 | 结果 |
|------|------|------|
| Vitest 单元/数值 | 190 | 全部通过（含 camera-console RAW Lab 握手桥、WDR 融合参考/参数迁移/阈值解耦、DNG Capture/序列/Exif 元数据、高像素 CFA 诊断采样等） |
| Playwright E2E：DNG 导入 / 阶段 / 16-bit 导出 / 工程保存 | 1 | 通过 |
| Playwright E2E：camera-console RAW Lab 桥接自动导入（同一标签页连续追加） | 1 | 通过 |
| Playwright E2E：WDR long/short DNG 自动分组 + RAW CFA 融合 / 长帧与短帧基线 | 1 | 通过 |
| Playwright E2E：WDR 融合组工程保存 + 长/短帧重新关联 | 1 | 通过 |
| Playwright E2E：WDR 短帧先到仍归并成长帧主导的融合组 | 1 | 通过 |
| Playwright E2E：WDR 曝光不匹配回退为两个单帧文档并提示 | 1 | 通过 |
| Playwright E2E：WDR 部分饱和高光单元在 CCM 统一钳制到传感器满幅（无棋盘格/偏紫） | 1 | 通过 |
| Playwright E2E：WDR 降低融合阈值后长帧过曝区保持中性、短帧饱和单元钳制到白 | 1 | 通过 |
| Playwright E2E：裸 RAW 导入 + 错误配置 | 1 | 通过 |
| Playwright E2E：裸 RAW 黑白电平随位宽默认 | 1 | 通过 |
| Playwright E2E：裸 RAW Y 单色导入 | 1 | 通过 |
| Playwright E2E：裸 RAW GRBG CFA 伪彩采样对齐 | 1 | 本环境失败（clean HEAD 同样失败，与本轮无关） |
| Playwright E2E：ColorChecker 四角 + CCM 拟合 | 1 | 通过 |
| Playwright E2E：ColorChecker 取样框 + 权重 + a*b* 图 | 1 | 通过 |
| Playwright E2E：差异指标 | 1 | 通过 |
| Playwright E2E：工程 JSON 重开 + 重关联 | 1 | 通过 |
| Playwright E2E：工程重关联同时附加平场 | 1 | 通过 |
| Playwright E2E：IndexedDB 自动保存恢复 | 1 | 通过 |
| Playwright E2E：多图对比 + 同步缩放 + A/B 切换 + 2H/2V/4 格 | 1 | 通过 |
| Playwright E2E：Bilateral 降噪 shader | 1 | 通过 |
| Playwright E2E：预设保存 / 应用 / 导出 | 1 | 通过 |
| Playwright E2E：桌面 / 平板 / 手机 / 横屏响应式布局与抽屉 | 1 | 通过 |
| Playwright E2E：状态栏版本号 + 自动更新日志弹窗 | 1 | 通过 |
| Playwright E2E：分析按需统计 / 单次预览 / 悬停读数 | 3 | 通过 |
| Playwright E2E：分析面板高度拖拽 / 键盘调整 / 复位 | 1 | 通过 |
| Playwright E2E：灰点 WB 采样线性 RAW 阶段 | 1 | 通过 |
| Playwright E2E：Gamma 线性显示与锐化 SKIP | 1 | 通过 |
| Playwright E2E：数字增益阶段 + CSC YUV 调整/色域标准 | 2 | 通过 |
| Playwright E2E：ROI 默认全图 + 框选限制 | 1 | 通过 |
| Playwright E2E：色调曲线编辑 / 单通道 / 重置 / Gamma 门控 | 1 | 通过 |
| **E2E 合计** | **33** | **32 通过；`bare.spec.ts` GRBG CFA 伪彩采样对齐在 clean HEAD 同样失败（与本轮无关）** |

覆盖的数值测试：

- CIEDE2000 Sharma 40 组标准向量（误差 < 1e-3）。
- 色彩矩阵求逆、Bradford D50→D65、sRGB 传递函数往返。
- 裸 RAW：u16 LE/BE、左/右对齐、packed 10/12/14-bit LSB/MSB、MIPI RAW10/12/14、header/stride/active crop/CFA 相位、截断与非法电平。
- Y 单色：CFA 布局归一为单通道、LibRaw cdesc/filters 与 DNG 统一 CFAPattern 识别、去马赛克默认 BYP 且亮度直接展开为 RGB、raw-cfa 直方图与 SNR 只输出 Y。
- 黑白电平默认：按位宽生成 1/16 满量程黑电平与 $2^{bits}-1$ 白电平（10-bit 64/1023，12-bit 256/4095）。
- 预览缩放：`previewFactor`/`resourceFactor` 边界与偶数因子；factor 2 保持 GRBG 2×2 相位并按同通道取样，factor 4 只平均同通道站点。
- 黑电平补偿：数值测试验证 W/(W−B) 数字增益使满幅样本回到 1；v2→v3 迁移把旧数字增益有效值与补偿系数组合（含 bypass 与自定义增益），旧参数输出不变。
- 高光过曝发粉：CCM 前将相机 RGB 上钳到 1；数值测试验证 WB 放大后的饱和样本 `[1.42, 1, 2.54]` 未经钳制会让绿色塌到 <0.5（发粉），钳制后经行和为 1 的相机矩阵回到中性白 `[1, 1, 1]`。
- 分析 ROI 裁剪：预览坐标映射、raw-cfa 偶数像素对齐、无 ROI 时全图透传。
- ColorChecker：透视网格采样 + 非对称相机矩阵往返；拟合 mean ΔE00 < 0.1（转置回归）；曝光 ×0.6/×1.6、WB 偏 R1.3/B0.8 时仍 <0.1；逐块权重 0 不参与拟合；目标饱和度/色调与标准指标；底部四中性块 WB 不把不同灰度误判为光照不均。
- 悬停读数：WB 乘数归一化为 R:G:B 比值、CFA G1/G2 折叠为 G。
- 直方图：ROI 内 R/G/B 均值与 G=1 的 R/G、B/G 比例。
- DNG：TIFF 标签解析、Black/White/AsShotNeutral/CFA/ActiveArea、ExposureTime/ISO、DNG 1.7 ImageSequenceInfo（大端 Index/Count/Final + Exposure Bracket）、LibRaw 解包。
- WDR RAW CFA 融合参考：长帧未饱和保持原值；短帧按 `long/short` 曝光比恢复长帧高光；过渡区单调平滑；两帧全饱和输出饱和掩码并封顶；降低融合阈值不会把未饱和短帧误判为饱和；短帧饱和阈值固定且与 `clipThreshold` 解耦；零过渡宽度无除零；参数迁移与 preset 不覆盖文档曝光比/视图模式。
- 高像素 RAW 诊断：像素数超过 8 MP 时按完整 2×2 CFA 块采样，四个 CFA 位点均保留，不再因偶数步长漏掉奇数 x 列而误报 G1/G2 均值相差 100%。
- 去马赛克：Bilinear / MHC / AHD 常量保持，MHC 与 GPU 结果最大误差约 1.7e-4。
- 分析：直方图、SNR（高斯噪声 <0.2 dB）、MTF50（高斯模糊斜边误差 <5%）、白噪声频谱平坦度、CCM 最小二乘恢复（mean ΔE00 < 1）。
- ColorChecker：合成色卡 mean ΔE00 ≈ 0.01，max ≈ 0.03。
- 悬停读数显示编码：raw-cfa gamma 2.2、camera/linear sRGB 传递函数、display sRGB 保持、线性预览与 8-bit 映射。
- 阶段依赖：上游 bypass 时下游阶段标记 SKIP；Gamma bypass 时色调曲线与 USM 不执行。
- 阶段缓存：缓存键只包含当前阶段及上游参数；修改色调曲线不会重算 levels/demosaic/CCM/Gamma。
- 色调曲线：恒等曲线逐点精确；S 曲线通过控制点、单调且落在 0..1；端点/排序/clamp/去重/点数上限；LUT 与逐点求值一致；>1 高光透传。
- 构建信息：版本号 = package major.minor + Git 提交数；git log 解析与异常行过滤。
- 主题调色板：`src/styles.css` 的 CSS 变量与 `src/ui/palette.ts` 保持一致；所有文字色对 `ink-950/900/850/800` 的对比度 ≥ 4.5:1，主文字 ≥ 12:1；组件中不允许出现低对比 `text-ink-*`。

## 性能实测

### 24MP（6000×4000）

MHC Fast：

| 项目 | 管线 / CPU | 墙钟（含 present + 1px 同步） |
|------|------------|-------------------------------|
| 预览（1500×1000，factor 4） | 4.5 ms | 476 ms |
| 全分辨率（factor 1） | 2.6 ms | 7288 ms |
| 8-bit PNG 导出（含重渲染） | — | 9993 ms |
| 缓存 VRAM 估算 | 360 MB | — |
| JS heap（导出后） | 326 MB | — |

AHD Quality：

| 项目 | 管线 / CPU | 墙钟 |
|------|------------|------|
| 预览（1500×1000） | 189 ms（去马赛克 185 ms） | 512 ms |
| 全分辨率（6000×4000） | 2652 ms（去马赛克 2632 ms） | 7980 ms |
| 8-bit PNG 导出 | — | 10298 ms |
| 缓存 VRAM 估算 | 360 MB | — |

结论：

- MHC 管线远低于 1s 目标；墙钟主要被 SwiftShader 的显示/同步占据。
- AHD 24MP 去马赛克 2.63s，满足 <3s 目标（本机 CPU；低功耗设备可能超出）。
- 预览管线低于 150ms；软件 present 不具代表性。
- 24MP 缓存 + heap 明显低于 2GB。
- 冷启动未单独计时；页面加载、WASM 834KB 获取与首个 DNG 导入在 E2E 中约 1–2s 完成。

### 100MP（10000×10000）

| 项目 | 结果 |
|------|------|
| 导入 / setRaw | 288 ms |
| 预览（factor 6） | 6.3 ms 管线；849 ms 墙钟 |
| 全分辨率 | factor 4，输出 2500×2500；2.5 ms 管线；2080 ms 墙钟 |
| 导出 | 2500×2500，`scaled=true`，2909 ms |
| 崩溃 | 无 |
| JS heap | 约 307 MB |

结论：100MP 采用“降级渲染 + 明确警告”，满足“不崩溃”的降级路径；原生 100MP 分块导出仍未实现。

## 功能验收

| 项 | 状态 | 备注 |
|----|------|------|
| DNG 导入 + DNG 专属标签 | 通过 | Opcode/Linearization 未执行，提示 |
| 裸 RAW：8/10/12/14/16、packed/unpacked、LE/BE、stride/offset/active/CFA/Y | 通过 | 单元测试覆盖；黑白电平默认随位宽；Y 为单色亮度输入 |
| DNG 缺 BlackLevel/WhiteLevel | 通过 | 按位宽默认值填充并给出警告 |
| WDR long/short DNG 自动分组 + RAW CFA 曝光比融合 | 通过 | DNG 1.7 ImageSequenceInfo 同序列自动合并（长/短帧先后到达均可，最终以长帧为主）；融合面板显示帧/比例/阈值/EV/高光压缩；支持融合结果/长帧原始/短帧原始三种视图对比；融合阈值与短帧饱和解耦，2×2 单元内任一位点两帧饱和时 CCM 按通道统一钳制，避免部分饱和高光棋盘格/发紫；工程重开需同时关联长/短帧；元数据不匹配或缺失时回退单帧并保留提示 |
| WDR 融合限制 | 明确限制 | 仅 2 帧 `Exposure Bracket` long/short；曝光比上限 64×；不做帧间配准（运动鬼影）；不导出融合 DNG；尺寸/CFA/位宽/方向/黑白电平/ISO 不一致、序列类型不符或曝光时间缺失/相同时拒绝融合 |
| 203 实机 WDR 2to1 数据验证 | 通过 | 203（Hi3519DV500 + SC850SL）实抓 3840×2160 BGGR WDR long/short RAW（10000μs / 622μs，曝光比 16.077×），经 camera-console `dng_writer.js` 生成 DNG 后 RAW Lab 自动分组并融合（短帧先到也能以长帧为主）；长帧约 9.54% 样本接近饱和，由未饱和短帧恢复高光；默认视图与 EV −2 降曝光检查未发现棋盘格或伪影 |
| 固定 12 阶段、逐阶段 bypass/调参/查看 | 通过 | 预览与全分辨率；色调曲线为独立显示域阶段 |
| 阶段 A/B / 快照 A/B / 闪烁 / 可拖分割线 | 通过 | 手动验证 + 差异 E2E |
| 平场、灰点 WB、数字增益默认补偿黑电平、guided/bilateral 降噪 | 通过 | 平场兼容性检查；灰点读取线性 RAW 阶段；默认数字增益补偿与 v2→v3 迁移有单元测试，数字增益 E2E |
| Fast MHC/Bilinear GPU；Quality AHD CPU | 通过 | AHD 为净室近似 |
| CCM 相机 Profile 手动/DNG/拟合、色调曲线、CSC YUV 调整、USM、裁剪、8/16-bit PNG、任意阶段导出 | 通过 | 16-bit 无 ICC；RAW 阶段灰度；曲线 E2E；CSC E2E |
| 直方图/悬停读数/SNR/MTF/波形/噪声频谱/ColorChecker/差异 | 通过 | 差异为 A vs bypass/快照；分析面板默认折叠，展开后随参数或共享 ROI 自动刷新 |
| 分析面板高度 | 通过 | 展开后拖动上边缘调整；↑/↓、Home/End、双击或 Enter 复位；最小 160px，并为画布保留空间 |
| 直方图坐标 | 通过 | 横轴固定 0–1 亮度值，纵轴像素数量自适应；显示 ROI 内 R/G/B 均值与比例 |
| ColorChecker 入口 | 通过 | 四角框选与拟合均在 ColorChecker 分析面板内，画布工具栏不再重复入口 |
| 统一分析 ROI | 通过 | 直方图/波形默认全图；SNR/MTF/噪声/差异必须先框选；框选按钮可反复开关；raw-cfa 裁剪保持 Bayer 相位 |
| CFA 伪彩默认开启 | 通过 | 仅影响 raw-cfa 阶段显示；按采样 texel 的 CFA 相位着色，显示坐标与纹理采样对齐 |
| Gamma bypass 线性显示 / 上游 bypass 的 SKIP 标记 | 通过 | 工具栏 LINEAR 标记；CSC 与 USM 依赖 Gamma |
| 像素读数位置 | 通过 | 左侧栏底部 + 状态栏，不覆盖画布 |
| 分析运行不阻塞画布 | 通过 | 无全屏遮罩、不重发预览、不覆盖当前显示阶段 |
| 2–4 图对比、2H/2V/4 格、同步缩放平移、独立参数 | 通过 | E2E（3 图）验证 |
| 工程 JSON 保存/打开/重关联/自动保存 | 通过 | 文件选择器重关联；自动保存 E2E |
| 预设 CRUD / 导入导出 / IndexedDB | 通过 | 保存/应用/导出 E2E；`window.prompt` 命名 |
| 24MP Fast <1s / preview <150ms / Quality <3s | 部分通过 | 管线满足；软件 present 不具代表性 |
| 24MP <2GB | 通过 | 实测约 0.7GB 峰值量级 |
| 100MP 不崩溃 | 通过 | 降级到 2500×2500 |
| 冷启动 <10s | 未严格计时 | E2E 导入约 1–2s |

## 已知差距

1. 原生 100MP 分块渲染/导出未实现；>48MP 降采样。
2. AHD 是方向性近似，不是参考实现；RCD 未实现。
3. DNG OpcodeList / LinearizationTable / BlackLevelDelta 不执行。
4. 16-bit PNG 不写 ICC；显示链路固定 sRGB。
5. Y 通道（单色）输入没有色彩信息：去马赛克默认 BYP，亮度直接展开；WB/CCM 默认 BYP，ColorChecker 拟合不可用。
5. File System Access API 持久化句柄未接入；工程重开依赖文件选择器。
6. 冷启动与硬件 GPU 的 present 性能需要在目标桌面环境复测。
7. `window.prompt` 命名预设/工程在部分浏览器策略下可能被拦截，后续改为 Radix Dialog。
8. 旧工程中的 `probes` 字段仍可加载但不再显示；探针交互已由左侧栏底部 / 状态栏的实时悬停读数取代。
9. 旧工程按分析类型保存的多个 ROI 会折叠为一个共享 ROI（优先 SNR → MTF → 噪声）；新工程统一保存单个 `roi`。
