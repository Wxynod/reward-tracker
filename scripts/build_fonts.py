"""正文 / 等宽字体：转成 woff2、按 unicode-range 切片，输出到 back/assets/fonts/（Worker 静态资源，不进 git）。

  Serif = Anthropic Serif（拉丁）+ 思源宋体 Source Han Serif CN（简体，TW 只补 CN 没有的繁体字）
  Sans  = Anthropic Sans（拉丁）+ 苹方 PingFang SC（简体，TC 只补 SC 没有的繁体字）
  Mono  = JetBrains Mono
标题用的 Instrument Serif、寒蝉端黑宋（front/fonts/cdhs.css）不在这里。

中文按 Google Fonts 的切法（@fontsource/noto-serif-sc 400.css 的编号切片，按字频排好），
页面只下载用到的切片；切片外剩下的字按码位每 200 个一片。

Anthropic Sans / Serif 和苹方不是开源字体：放在 fonts/<版本>/p/ 下，Worker 只发给登录后的会话
（src/index.js 的 serveFont）；思源宋体和 JetBrains Mono 是 SIL OFL 1.1，公开。

用法：
  python3 -I scripts/build_fonts.py <src> <noto-serif-sc 400.css> <back/assets/fonts>
<src> 下面放：
  anth/AnthropicSansText-Regular.otf …、AnthropicSerifDisplay-Bold.otf …（PostScript 名命名）
  shs/SourceHanSerifCN-{Regular,Medium,SemiBold,Bold}.otf、SourceHanSerifTW-*.otf、LICENSE.txt
      （github.com/adobe-fonts/source-han-serif，release 分支 SubsetOTF/CN、SubsetOTF/TW）
  pf/PingFangSC-{Regular,Medium,Semibold}.otf、PingFangTC-*.otf
  jb/JetBrainsMono-{Regular,Italic,Medium,SemiBold,Bold,BoldItalic}.ttf、OFL.txt
      （github.com/JetBrains/JetBrainsMono，fonts/ttf）
"""
import os, re, sys, shutil
from concurrent.futures import ProcessPoolExecutor
from fontTools.ttLib import TTFont
from fontTools import subset

VERSION = "v1"   # 换字体文件时加一，URL 跟着变，浏览器缓存（immutable 一年）自然失效

# 中文界面里 “ ” ‘ ’ … — 用中文字体的全角字形（拉丁字体在前时，这几个标点会被画成西文窄标点）
PUNCT = [0x2014, 0x2018, 0x2019, 0x201C, 0x201D, 0x2026]
# 等宽字体：常用拉丁一片，其余一片
LATIN = set(range(0x20, 0x100)) | {0x131, 0x152, 0x153, 0x2BB, 0x2BC, 0x2C6, 0x2DA, 0x2DC, 0x2212, 0x2215, 0x20AC, 0x2122, 0xFEFF, 0xFFFD} | set(range(0x2000, 0x2070))


GROUPS = {
    "latin": "Anthropic Sans / Serif（Text + Display）。",
    "sans-cjk": "苹方 PingFang SC / TC。",
    "serif-cjk": "思源宋体 Source Han Serif CN / TW（SIL OFL 1.1）。",
    "mono": "JetBrains Mono（SIL OFL 1.1）。",
}
PRIVATE = {"latin", "sans-cjk"}


def parse_range(r):
    s = set()
    for part in r.split(','):
        part = part.strip().upper().replace('U+', '')
        if not part:
            continue
        if '-' in part:
            a, b = part.split('-'); s.update(range(int(a, 16), int(b, 16) + 1))
        else:
            s.add(int(part, 16))
    return s


def fmt_range(cps):
    cs = sorted(cps); out = []; a = b = cs[0]
    for c in cs[1:]:
        if c == b + 1: b = c
        else: out.append((a, b)); a = b = c
    out.append((a, b))
    return ','.join(f"U+{a:x}" if a == b else f"U+{a:x}-{b:x}" for a, b in out)


def cmap_of(path):
    f = TTFont(path, lazy=True)
    return set(cp for cp in f.getBestCmap() if cp >= 0x20)


def subset_job(args):
    src, out, cps = args
    f = TTFont(src)
    have = set(f.getBestCmap()) & cps
    if not have:
        return None
    o = subset.Options(); o.flavor = 'woff2'; o.hinting = False; o.desubroutinize = True
    o.name_IDs = [0, 1, 2, 3, 4, 5, 6]; o.layout_features = ['*']; o.notdef_outline = True
    s = subset.Subsetter(o); s.populate(unicodes=have); s.subset(f)
    os.makedirs(os.path.dirname(out), exist_ok=True)
    subset.save_font(f, out, o)
    return out, have, os.path.getsize(out)


def chunks(cps, n=200):
    cs = sorted(cps)
    return [set(cs[i:i + n]) for i in range(0, len(cs), n)]


def face(family, weight, style, url, rng):
    return (f'@font-face{{font-family:"{family}";font-style:{style};font-weight:{weight};font-display:swap;'
            f'src:url({url}) format("woff2");unicode-range:{rng}}}')


def main(src, slice_css, root):
    css = open(slice_css, encoding='utf-8').read()
    google_raw = [r.strip() for _, r in re.findall(r"noto-serif-sc-\[(\d+)\]-400-normal \*/.*?unicode-range:\s*([^;]+);", css, re.S)]
    google = [parse_range(r) for r in google_raw]
    base = f"{root}/{VERSION}"
    shutil.rmtree(base, ignore_errors=True)
    jobs = []      # (src, out, cps)
    # 按字体组分 CSS，页面只加载当前字体组用得到的：
    #   公开  css/serif-cjk.css（思源宋体）、css/mono.css（JetBrains Mono）
    #   登录后 p/css/latin.css（Anthropic Sans / Serif，很小，总是加载）、p/css/sans-cjk.css（苹方）
    faces = {g: [] for g in GROUPS}   # (family, weight, style, relpath, unicode-range 或 None)

    # rng：Google 切片沿用它原本的 unicode-range（各字重、各字体相同，CSS 短、压缩率高；
    # 区间里字体没有的字，浏览器下载切片后找不到字形，自然落到下一个字体）；其余写实际码位
    def add(group, family, weight, style, srcfile, rel, cps, rng=None):
        rel = ("p/" if group in PRIVATE else "") + rel
        jobs.append((srcfile, f"{base}/{rel}", cps))
        faces[group].append((family, weight, style, rel, rng))

    # ---- 拉丁：Anthropic Sans / Serif，Text（正文）+ Display（大标题），每个字重一个文件
    for fam, short in (("Sans", "as"), ("Serif", "ar")):
        for opt in ("Text", "Display"):
            for fn in sorted(os.listdir(f"{src}/anth")):
                m = re.match(rf"Anthropic{fam}{opt}-(\w+)\.otf$", fn)
                if not m:
                    continue
                p = f"{src}/anth/{fn}"
                w = TTFont(p, lazy=True)['OS/2'].usWeightClass
                style = "italic" if "Italic" in m.group(1) else "normal"
                family = f"RT {fam}" + (" Display" if opt == "Display" else "")
                add("latin", family, w, style, p, f"{short}{opt[0].lower()}/{w}{'i' if style == 'italic' else ''}.woff2", cmap_of(p))

    # ---- 中文：简体主字库按 Google 切片；繁体只补简体没有的字；中文标点单独一小片
    cjk = (
        ("Serif", "shs", "serif-cjk", "shs/SourceHanSerifCN-{}.otf", "shs/SourceHanSerifTW-{}.otf",
         (("Regular", "400"), ("Medium", "500"), ("SemiBold", "600"), ("Bold", "700 900"))),
        ("Sans", "pf", "sans-cjk", "pf/PingFangSC-{}.otf", "pf/PingFangTC-{}.otf",
         (("Regular", "400"), ("Medium", "500"), ("Semibold", "600 900"))),
    )
    for fam, short, kind, sc_pat, tc_pat, weights in cjk:
        for wname, w in weights:
            sc, tc = f"{src}/{sc_pat.format(wname)}", f"{src}/{tc_pat.format(wname)}"
            sc_cm, tc_cm = cmap_of(sc), cmap_of(tc)
            wd = w.split()[0]
            rest = set(sc_cm)
            for i, g in enumerate(google):
                part = g & sc_cm
                if part:
                    add(kind, f"RT {fam} CJK", w, "normal", sc, f"{short}/{wd}/{i}.woff2", part, google_raw[i].replace(" ", ""))
                    rest -= part
            for j, part in enumerate(chunks(rest), start=len(google)):
                add(kind, f"RT {fam} CJK", w, "normal", sc, f"{short}/{wd}/{j}.woff2", part)
            for j, part in enumerate(chunks(tc_cm - sc_cm)):
                add(kind, f"RT {fam} CJK TC", w, "normal", tc, f"{short}-tc/{wd}/{j}.woff2", part)
            add(kind, f"RT {fam} Punct", w, "normal", sc, f"{short}/{wd}/punct.woff2", set(PUNCT))

    # ---- 等宽：JetBrains Mono
    for fn, w, style in (("Regular", 400, "normal"), ("Italic", 400, "italic"), ("Medium", 500, "normal"),
                         ("SemiBold", 600, "normal"), ("Bold", 700, "normal"), ("BoldItalic", 700, "italic")):
        p = f"{src}/jb/JetBrainsMono-{fn}.ttf"
        cm = cmap_of(p)
        tag = f"{w}{'i' if style == 'italic' else ''}"
        add("mono", "RT Mono", w, style, p, f"jbm/{tag}-latin.woff2", cm & LATIN)
        add("mono", "RT Mono", w, style, p, f"jbm/{tag}-ext.woff2", cm - LATIN)

    with ProcessPoolExecutor() as ex:
        res = list(ex.map(subset_job, jobs, chunksize=4))
    got = {r[0][len(base) + 1:]: r for r in res if r}

    for group, desc in GROUPS.items():
        priv = group in PRIVATE
        lines = [f"/* 由 scripts/build_fonts.py 生成，不要手改。{desc}"
                 + ("只发给登录后的会话，__K__ 由 Worker 换成字体令牌。" if priv else "") + " */"]
        for family, w, style, rel, rng in faces[group]:
            r = got.get(rel)
            if not r:
                continue
            url = "../" + (rel[2:] + "?k=__K__" if priv else rel)
            lines.append(face(family, w, style, url, rng or fmt_range(r[1])))
        out = f"{base}/{'p/' if priv else ''}css/{group}.css"
        os.makedirs(os.path.dirname(out), exist_ok=True)
        open(out, "w", encoding="utf-8").write("\n".join(lines) + "\n")
        print(group, len(lines) - 1, "faces", os.path.getsize(out) // 1024, "KiB")

    # 公开字体的响应头（Worker 静态资源的 _headers）：跨域读字体要 CORS；字体文件按版本号放，缓存一年
    immutable = "public, max-age=31536000, immutable"
    rules = [("/fonts/*", ["Access-Control-Allow-Origin: *", "X-Content-Type-Options: nosniff"]),
             (f"/fonts/{VERSION}/css/*", ["Cache-Control: public, max-age=86400"])]
    rules += [(f"/fonts/{VERSION}/{d}/*", [f"Cache-Control: {immutable}"]) for d in ("shs", "shs-tc", "jbm")]
    open(f"{os.path.dirname(root.rstrip('/'))}/_headers", "w").write(
        "# 由 scripts/build_fonts.py 生成。fonts/*/p/ 由 Worker 自己加响应头（_headers 不作用于 Worker 返回的响应）\n"
        + "".join(f"{path}\n" + "".join(f"  {h}\n" for h in hs) for path, hs in rules))

    os.makedirs(f"{base}/licenses", exist_ok=True)
    shutil.copy(f"{src}/shs/LICENSE.txt", f"{base}/licenses/SourceHanSerif-OFL.txt")
    shutil.copy(f"{src}/jb/OFL.txt", f"{base}/licenses/JetBrainsMono-OFL.txt")

    total = sum(r[2] for r in got.values())
    biggest = max(got.values(), key=lambda r: r[2])
    print(f"{len(got)} files, {total / 1048576:.1f} MiB, largest {biggest[0][len(base) + 1:]} {biggest[2] / 1024:.0f} KiB")


if __name__ == '__main__':
    main(*sys.argv[1:4])
