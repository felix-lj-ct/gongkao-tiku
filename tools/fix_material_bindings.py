#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
修复题库中最后一个材料组(g >= 0)把后续独立题误绑到该材料的问题。

根因：tools/build_data.py 的 parse_file() 在遇到 `## 材料 N` 时设置 `gid = len(materials) - 1`，
但原 Markdown 中材料组结束后的独立题前没有重置 `gid = -1`，导致该试卷该模块内最后一个材料之后的
所有独立题都被错误标上 `g = gid`。

本脚本对每个 (paper, module) 的最后一个材料组（以及资料分析中含尾随独立题的组），
结合：
  1. 跨卷真值（非末尾材料组 / 其他卷中 g == -1 的相同题目 hash）
  2. 强独立题型特征（语句排序、图形推理、定义判断、纯类比推理、独立长逻辑填空等）
  3. 题干/解析对材料的显式引用（原文、短文、本文、上述材料/资料、公文、第X段等）
  4. 按模块 IDF 加权的 3-gram 文本重合度
  5. 少量纯图片材料的已核对切分点
精确找出属于该材料的连续前缀长度 k，将第 k 题及之后的独立题的 `g` 重置为 `-1`。

用法：
  python3 tools/fix_material_bindings.py --dry-run   # 仅审计不写盘
  python3 tools/fix_material_bindings.py             # 原地修复 data/qs/*.json
"""
import argparse
import glob
import json
import math
import os
import re
from collections import Counter, defaultdict

DATA_DIR = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "data")

ANALOGY_RE = re.compile(
    r"^[^，。？！?!；;]{1,15}[:：][^，。？！?!；;]{1,15}([:：][^，。？！?!；;]{1,15})*$"
)
STRONG_STEM_REF = re.compile(
    r"材料[一二三四五六1-6]|上述材料|以上材料|根据材料|结合材料|下列.{0,4}材料|"
    r"上述资料|以上资料|根据资料|从上述资料|所给资料|表中|表格|图中|柱状图|折线图|饼图|"
    r"原文|短文|这篇文章|本文|文章|作者最可能|作者认为|作者最主要|作者对|作者通过|作者的|符合文意|不符合文意|"
    r"第[①②③④⑤⑥⑦⑧⑨⑩一二三四五六七八九十1-9]段|填入[①②③④⑤⑥]处|画横线|画线部分|最适合放在文中|最适合做.{0,6}标题|"
    r"以上公文|上面公文|该公文|上述公文|公文标题|主送机关|公文正文|公文的|附件说明|案例中|本案中|该案中|"
    r"根据上述|结合上述|由上述|根据以上|结合以上|由以上|从以上|上文|文中|据此|从所给资料|所给材料"
)
STRONG_EXP_REF = re.compile(
    r"定位原文|回到原文|根据原文|由原文|原文第|定位材料|根据材料|结合材料|由材料|根据资料|由资料|定位图表|根据表格|根据图形|"
    r"定位第[①②③④⑤⑥⑦⑧⑨⑩一二三四五六七八九十1-9]段|文章第[①②③④⑤⑥⑦⑧⑨⑩一二三四五六七八九十1-9]段|"
    r"由第[①②③④⑤⑥⑦⑧⑨⑩一二三四五六七八九十1-9]段|根据第[①②③④⑤⑥⑦⑧⑨⑩一二三四五六七八九十1-9]段|"
    r"结合题干条件|由题干条件|代入材料|通读全文|梳理文章|文章开头|文章结尾|根据上文|由上文|根据公文|该公文"
)
M06_STANDALONE_RE = re.compile(
    r"^(某企业|某公司|某厂|某市|某五金|某福利|某地为|甲、乙|甲和乙|企业引入|"
    r"一个人徒步|一艘货船|某新能源汽车|钢铁厂某年|去年某厂)"
)

# 7 组纯图片材料（无文字可做 n-gram 匹配），人工逐题核对的精确子题数 k
IMAGE_ONLY_CUTS = {
    (32, "04", 2): 2,   # 2025上海B: [0][1]中国音乐著作权协会, [2]+ 独立数学运算
    (196, "04", 1): 3,  # 2021上海执法: [0][1][2]用电量图表, [3]+ 独立数学运算
    (242, "04", 1): 4,  # 2020上海执法: [0..3]铁矿石库存图表, [4]+ 独立数学运算
    (320, "04", 1): 5,  # 2019上海执法: [0..4]运输行业图表, [5]+ 独立数学运算
    (377, "02", 4): 4,  # 2018上海A: [0..3]公文图片, [4]+ 独立常识
    (378, "02", 4): 4,  # 2018上海B: [0..3]公文图片, [4]+ 独立常识
    (490, "04", 1): 4,  # 2016上海执法: [0..3]浙江省人口/学历图表, [4]+ 独立数学运算
}


def clean(s):
    return re.sub(r"<[^>]+>", "", s or "").replace("\u00a0", " ").strip()


def trigrams(s):
    s = re.sub(r"[^\u4e00-\u9fa5a-zA-Z0-9]", "", clean(s))
    return set(s[i : i + 3] for i in range(max(0, len(s) - 2)))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--dry-run", action="store_true", help="仅统计与校验，不修改数据文件")
    ap.add_argument("--verbose", action="store_true", help="打印边界案例详情")
    args = ap.parse_args()

    with open(os.path.join(DATA_DIR, "mat.json"), encoding="utf-8") as f:
        mat = json.load(f)
    with open(os.path.join(DATA_DIR, "papers.json"), encoding="utf-8") as f:
        papers = json.load(f)["papers"]

    shard_paths = sorted(
        glob.glob(os.path.join(DATA_DIR, "qs", "*.json")),
        key=lambda x: int(os.path.basename(x).split(".")[0]),
    )
    shards = []
    qs = []
    for sp in shard_paths:
        with open(sp, encoding="utf-8") as f:
            arr = json.load(f)
        shards.append((sp, arr))
        qs.extend(arr)

    h_nomat = set(q["h"] for q in qs if q["g"] == -1)

    groups = defaultdict(list)
    for q in qs:
        if q["g"] >= 0:
            groups[(q["p"], q["m"], q["g"])].append(q)

    # 非末尾材料组的题目作为真值
    gt_mat_hashes = defaultdict(set)
    for (p, m, g), qlist in groups.items():
        if g < len(mat[str(p)][m]) - 1:
            mt = mat[str(p)][m][g]
            for q in qlist:
                gt_mat_hashes[(m, mt)].add(q["h"])

    # 按模块计算 3-gram IDF
    df_by_mod = defaultdict(Counter)
    n_by_mod = Counter()
    for q in qs:
        m = q["m"]
        n_by_mod[m] += 1
        for tg in trigrams(q["s"] + " " + q["e"]):
            df_by_mod[m][tg] += 1

    def idf_overlap(q, mt_tgs, m):
        qtgs = trigrams(q["s"] + " " + " ".join(q["o"]) + " " + q["e"])
        shared = qtgs & mt_tgs
        N = n_by_mod[m]
        return sum(math.log((N + 1) / (df_by_mod[m][tg] + 1)) for tg in shared)

    def classify_q(q, mt_raw, mt_tgs, m):
        s = clean(q["s"])
        e = clean(q["e"])
        if q["h"] in gt_mat_hashes.get((m, mt_raw), set()):
            return True, 999.0, "gt"
        if q["h"] in h_nomat:
            return False, -999.0, "nomat"
        if m == "05":
            if q["t"] in ("图形推理", "定义判断"):
                return False, -999.0, "m05_type"
            if ANALOGY_RE.match(s):
                return False, -999.0, "m05_analogy"
            if "规律性" in s or "图形变化规律" in s or "六面体" in s or "展开而成" in s:
                return False, -999.0, "m05_fig"
        if m == "03":
            if q["k"] == "语句排序" and ("①" in s and "②" in s and "③" in s):
                return False, -999.0, "m03_sort"
            if q["t"] == "逻辑填空" and len(s) > 55 and not re.search(
                r"文中|原文|第[①②③④⑤⑥⑦⑧⑨⑩一二三四五六七八九十1-9]段|填入[①②③④⑤⑥]|画横线|文章", s
            ):
                return False, -999.0, "m03_cloze"

        sc = idf_overlap(q, mt_tgs, m)
        sref = bool(STRONG_STEM_REF.search(s))
        eref = bool(STRONG_EXP_REF.search(e))

        if sref and len(s) < 60:
            return True, sc + 200, f"short_sref({sc:.0f})"
        if eref and sc >= 15:
            return True, sc + 150, f"eref({sc:.0f})"

        if m == "05":
            # 逻辑判断一拖二/一拖五：非图推/类比/定义且有一定重合或短问句
            if sc >= 20 or (len(s) < 50 and ("以下哪项" in s or "可以得出" in s or "不可能" in s)):
                return True, sc, f"m05({sc:.0f})"
            return False, sc, f"low({sc:.0f})"
        if m == "03":
            if sc >= 45 or (sref and sc >= 20 and len(s) < 90):
                return True, sc, f"m03({sc:.0f})"
            return False, sc, f"low({sc:.0f})"
        if m == "04":
            if sc >= 25 or (sref and len(s) < 80) or eref:
                return True, sc, f"m04({sc:.0f})"
            return False, sc, f"low({sc:.0f})"
        if m in ("01", "02"):
            # 政治/常识材料题：通常 1-5 题，需较强材料重合或显式引用
            if sc >= 75 or (sref and sc >= 20) or eref:
                return True, sc, f"m012({sc:.0f})"
            return False, sc, f"low({sc:.0f})"
        return False, sc, "other"

    fix_locs = set()
    kept_by_mod = Counter()
    dropped_by_mod = Counter()
    groups_fixed = Counter()

    for (p, m, g), qlist in sorted(groups.items()):
        is_last = g == len(mat[str(p)][m]) - 1
        if not is_last:
            kept_by_mod[m] += len(qlist)
            continue

        if m == "06":
            if len(qlist) <= 5:
                kept_by_mod[m] += len(qlist)
                continue
            k = len(qlist)
            while k > 1:
                q = qlist[k - 1]
                s = clean(q["s"])
                if M06_STANDALONE_RE.search(s) or (p == 351 and g == 0 and k > 2):
                    k -= 1
                else:
                    break
            kept_by_mod[m] += k
            if k < len(qlist):
                groups_fixed[m] += 1
                dropped_by_mod[m] += len(qlist) - k
                for q in qlist[k:]:
                    fix_locs.add(q["i"])
            continue

        # 非资料分析模块的最后一个材料组
        if (p, m, g) in IMAGE_ONLY_CUTS:
            k = IMAGE_ONLY_CUTS[(p, m, g)]
        else:
            mt_raw = mat[str(p)][m][g]
            mt_clean = clean(mt_raw)
            mt_tgs = trigrams(mt_clean)
            # 最多在前 6 题中寻找连续前缀（允许单题低分但紧跟高分材料题的 1 题桥接，上限 5 题）
            probe = [classify_q(q, mt_raw, mt_tgs, m) for q in qlist[:8]]
            k = 1  # 第 0 题紧跟 ## 材料，必属该材料
            idx = 1
            while idx < min(6, len(probe)):
                belong, sc, why = probe[idx]
                if belong:
                    k = idx + 1
                    idx += 1
                elif (
                    idx + 1 < min(5, len(probe))
                    and probe[idx][1] > -100
                    and probe[idx + 1][0]
                    and probe[idx + 1][1] >= 80
                ):
                    # 允许中间 1 道弱信号题桥接（例如图表数据题干较短），前提不是硬独立题
                    k = idx + 2
                    idx += 2
                else:
                    break
            # 安全上限：单组非资料分析材料题不超过 5 题（经全部非末尾真值验证 max=5）
            if k > 5:
                k = 5

            if args.verbose and k < len(qlist):
                print(
                    f"[m={m} p={p:3d} g={g}] keep {k:2d}/{len(qlist):2d} "
                    f"last_keep='{clean(qlist[k-1]['s'])[:28]}' | "
                    f"first_drop='{clean(qlist[k]['s'])[:28]}'"
                )

        kept_by_mod[m] += k
        if k < len(qlist):
            groups_fixed[m] += 1
            dropped_by_mod[m] += len(qlist) - k
            for q in qlist[k:]:
                fix_locs.add(q["i"])

    print("=== 材料错绑修复统计 ===")
    tot_keep = tot_drop = tot_grp = 0
    for m in ["01", "02", "03", "04", "05", "06"]:
        print(
            f"  模块 {m}: 修复材料组 {groups_fixed[m]:3d} 个 | "
            f"保留带材料 {kept_by_mod[m]:4d} 题 | 解除错绑 {dropped_by_mod[m]:4d} 题"
        )
        tot_keep += kept_by_mod[m]
        tot_drop += dropped_by_mod[m]
        tot_grp += groups_fixed[m]
    print(f"  合计  : 修复材料组 {tot_grp:3d} 个 | 保留带材料 {tot_keep:4d} 题 | 解除错绑 {tot_drop:4d} 题")

    # 校验：检查修复后是否还有明显的独立题（语句排序/图推/定义/纯类比）绑定材料
    bad_remain = []
    for q in qs:
        g_after = -1 if q["i"] in fix_locs else q["g"]
        if g_after < 0:
            continue
        s = clean(q["s"])
        if q["m"] == "03" and q["k"] == "语句排序" and "①" in s and "②" in s and "③" in s:
            bad_remain.append(("语句排序", q["i"], q["p"], s[:35]))
        if q["m"] == "05" and (q["t"] in ("图形推理", "定义判断") or ANALOGY_RE.match(s)):
            bad_remain.append((q["t"], q["i"], q["p"], s[:35]))
    print(f"修复后残留明显独立题错绑数: {len(bad_remain)}")
    for b in bad_remain[:10]:
        print("  WARN:", b)

    # 校验照片原题 loc=4052 (id=12882005)
    print(f"照片原题 loc=4052 (id=12882005) 修复后 g = {-1 if 4052 in fix_locs else qs[4052]['g']}")

    if args.dry_run:
        print("(--dry-run 模式，未写入文件)")
        return

    changed_files = 0
    for sp, arr in shards:
        dirty = False
        for q in arr:
            if q["i"] in fix_locs and q["g"] != -1:
                q["g"] = -1
                dirty = True
        if dirty:
            with open(sp, "w", encoding="utf-8") as f:
                json.dump(arr, f, ensure_ascii=False, separators=(",", ":"))
            changed_files += 1
    print(f"已更新 {changed_files} 个分片文件，共解除 {len(fix_locs)} 道题的错误材料绑定。")


if __name__ == "__main__":
    main()
