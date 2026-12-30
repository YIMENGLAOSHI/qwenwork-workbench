# NOTICE

本仓属千界花园生态。**不申请专利、不持权益。**

## 许可范围

本仓 SPDX 标识：`MIT`。（注：未写入 `LICENSE` 正文尾部 —— 实测 GitHub 的许可模板匹配对 MIT 正文之后的额外行敏感，加了 `SPDX-License-Identifier` 行会被判为 `Other`。）

- 本仓自有代码（`app.js`、`app2.js`、`studio.js`、`index.html`）：MIT，见 `LICENSE`。
- `three.min.js`：**第三方库 Three.js**，非本仓作者作品。
  - 其文件头保留原始声明：`Copyright 2010-2021 Three.js Authors` /
    `SPDX-License-Identifier: MIT`（该头部未被剥离，归属完整）。
  - Three.js 以 MIT 许可分发，允许在保留版权与许可声明的前提下再分发。
  - 上游：<https://github.com/mrdoob/three.js/>
  - 本仓内副本为 2021 年版构建，**非最新版**，请勿据此判断当前 Three.js 行为。

## 数值同源代码

`app.js` 与 `studio.js` 的头部注释已声明：其作曲引擎与工程仿真（梁切片 /
Q4 平面应力 FEM / 机构联动）的**数值锚与桌面 Python 版同源**，来源为

- [ai-revit-refactored](https://github.com/YIMENGLAOSHI/ai-revit-refactored)
  （`src/TryIt/` 等，MIT，同一作者）

同源意味着公式与锚点一致，**不是**文件级 vendored 复制；本仓为浏览器内实现。

## 三方构成小结

| 文件 | 来源 | 许可 |
|---|---|---|
| `app.js` / `app2.js` / `studio.js` / `index.html` | 本仓作者 | MIT |
| `three.min.js` | Three.js Authors (2010-2021) | MIT（第三方，声明保留在文件内） |
