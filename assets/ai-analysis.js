/* 公考行测 AI 分析引擎与内置方法论库
   依赖数据: Store.log / Store.drillHistory / Store.paperHistory / Store.wrong + 题库分片 */
'use strict';

(function (global) {
  const MNAME_LOCAL = {
    '01': '政治理论',
    '02': '常识判断',
    '03': '言语理解与表达',
    '04': '数量关系',
    '05': '判断推理',
    '06': '资料分析',
  };

  /* ---------------- 内置公考行测方法论库 ----------------
     依据：国家公务员局《2026 年度中央机关及其直属机构考试录用公务员公共科目笔试大纲》、
     粉笔《行测的思维》、花生十三体系、KeWang0622/kaogong-skill。 */
  const METHODS = {
    // 一、言语理解与表达
    '03:逻辑填空': {
      key: '03:逻辑填空',
      mod: '03',
      type: '逻辑填空',
      signal: '题干挖 1-3 个词空，问依次填入画横线部分最恰当的一项。',
      steps: '先找解释、转折、并列、递进标志词；从提示最明确的空切入排除，再比搭配、感情色彩和程度轻重。',
      source: '粉笔《行测的思维》郭熙言语 / 花生十三语境对应法',
      targetSec: 40,
      recCount: 20,
      drill: { m: '03', t: '逻辑填空' },
      details: [
        '解释说明标志：比如、即、冒号、破折号、同义复现，横线词必须与解释句语义呼应。',
        '转折与并列：转折词前后语义相反或相对，顿号与「和、也」引导近义或反义并列。',
        '先易后难：优先做区分度最高的空，不在两个近义词上反复纠结。',
        '搭配核对：核对主谓、动宾、修饰语搭配对象，排除感情色彩或程度不符的选项。',
      ],
    },
    '03:中心理解': {
      key: '03:中心理解',
      mod: '03',
      type: '中心理解 / 意图判断',
      signal: '问文段主要说明、强调、意在说明或告诉我们什么。',
      steps: '定位转折后、因果「因此/所以」后及必要条件对策句；判断总分/分总结构；抓高频主题词排除片面与过度引申项。',
      source: '粉笔《行测的思维》郭熙言语',
      targetSec: 50,
      recCount: 20,
      drill: { m: '03', t: '片段阅读', k: '中心理解' },
      details: [
        '关联词定位重点：转折之后、因果结论之后、必要条件（只有/必须/应该）引导的对策句。',
        '行文脉络：识别总分、分总、总分总、分分并列，分分并列需全面概括，不能只选半截。',
        '主题词核验：正确选项必须包含文段核心主题词，排除无主题词或偷换主题词的选项。',
        '干扰项特征：背景引入、举例论证、反面论证、无中生有和过度引申。',
      ],
    },
    '03:细节判断': {
      key: '03:细节判断',
      mod: '03',
      type: '细节判断',
      signal: '问根据材料可以推出、说法正确或不正确、符合或不符合文意。',
      steps: '先读四个选项画关键词，再回原文逐项定位核对，排查无中生有、偷换概念、时态、逻辑和绝对化表述。',
      source: '粉笔《行测的思维》郭熙言语',
      targetSec: 55,
      recCount: 20,
      drill: { m: '03', t: '片段阅读', k: '细节判断' },
      details: [
        '倒读提速：先看选项，优先核对含绝对词（必然、所有、唯一、彻底）或比较词的选项。',
        '六类常见设错：无中生有、偷换概念、偷换时态（已然/未然）、偷换逻辑（因果倒置/强加因果）、绝对化、程度加重。',
        '审清问法：圈出「正确」还是「不正确」，避免看反选错。',
      ],
    },
    '03:标题填入': {
      key: '03:标题填入',
      mod: '03',
      type: '标题填入',
      signal: '问最适合做这段文字标题的是哪一项。',
      steps: '按中心理解先定主旨和核心主题词，再选紧扣主旨、简洁准确的选项，避开只写局部例子的选项。',
      source: '粉笔《行测的思维》郭熙言语',
      targetSec: 45,
      recCount: 20,
      drill: { m: '03', t: '片段阅读', k: '标题填入' },
      details: [
        '先定主旨再选标题：新闻类看导语，议论类看中心论点，说明类看说明对象及特征。',
        '必须包含核心主题词，排除范围过大、范围过小或只覆盖某个例子的选项。',
      ],
    },
    '03:语句填空': {
      key: '03:语句填空',
      mod: '03',
      type: '语句填空（衔接）',
      signal: '文段挖出一整句长横线，问填入画横线部分最恰当的一项。',
      steps: '先看横线位置（居首总领、居中承上启下、居尾总结）；按话题一致提炼前后文高频主题词，核对指代与句式。',
      source: '粉笔《行测的思维》郭熙言语 / 花生十三言语体系',
      targetSec: 50,
      recCount: 20,
      drill: { m: '03', t: '语句表达', k: '语句填空' },
      details: [
        '位置定功能：横线在开头总领下文，在中间承上启下，在结尾总结前文或提出对策。',
        '话题一致：先提取横线前后紧邻句的核心话题词，直接排除不含该话题词的选项。',
        '衔接校验：检查指代词（这、其、此）指代对象是否清晰，关联词和句式是否对称。',
      ],
    },
    '03:语句排序': {
      key: '03:语句排序',
      mod: '03',
      type: '语句排序',
      signal: '给出 5-6 个带序号句子，问重新排列语序最恰当的一项。',
      steps: '对比选项定首句，排除举例、指代开头、关联词后半句；用指代词、关联词和重复主题词做捆绑；最后比尾句定答案。',
      source: '花生十三排序四步法 / 粉笔《行测的思维》郭熙言语',
      targetSec: 55,
      recCount: 20,
      drill: { m: '03', t: '语句表达', k: '语句排序' },
      details: [
        '首句排除：不选指代词开头（这、该、其）、关联词后半句（但是、因此、而且）、举例句和反面论证句。',
        '捆绑锁定：通过指代词回指、配套关联词、共同主题词和顶针衔接锁定相邻两句。',
        '顺序验证：按时间顺序、先背景后细节、先提出问题后给出对策校验剩余选项。',
        '尾句收束：总结句与对策句（必须、应当）优先放末尾。',
      ],
    },
    '03:接语选择': {
      key: '03:接语选择',
      mod: '03',
      type: '接语选择',
      signal: '问文段接下来最有可能讲述的是什么。',
      steps: '重点读尾句落脚点和新引入的概念，选紧承尾句话题的选项，排除前文已经展开论述的内容。',
      source: '粉笔《行测的思维》郭熙言语',
      targetSec: 40,
      recCount: 20,
      drill: { m: '03', t: '片段阅读', k: '下文推断' },
      details: [
        '聚焦尾句：前文只做背景铺垫，核心看最后一句的宾语、新概念或提出的问题。',
        '干扰排除：前文已经充分论述过的内容不再选；与尾句完全无关的新话题不选。',
      ],
    },
    '03:态度词句': {
      key: '03:态度词句',
      mod: '03',
      type: '态度观点 / 词句理解',
      signal: '问作者态度观点，或问文段中某个词语、句子的含义。',
      steps: '词句理解定位原句并精读前后紧邻两句解释；态度观点抓评价性形容词与转折后表态，无明确表态则选客观中性。',
      source: '粉笔《行测的思维》郭熙言语',
      targetSec: 45,
      recCount: 20,
      drill: { m: '03', t: '片段阅读' },
      details: [
        '词句理解遵循就近原则：重点看该词句前后的解释句、破折号和冒号说明。',
        '态度观点区分作者态度与他人观点，不要把援引对象的观点误当作者立场。',
      ],
    },

    // 二、判断推理
    '05:图形推理': {
      key: '05:图形推理',
      mod: '05',
      type: '图形推理',
      signal: '给出图形序列、九宫格、六图分组或立体展开图。',
      steps: '元素相同看位置（平移旋转翻转），相似看样式（遍历加减同异黑白运算），不同先看属性（对称曲直开闭）再看数量（面线点素）。',
      source: '粉笔《行测的思维》宋文涛判断',
      targetSec: 45,
      recCount: 20,
      drill: { m: '05', t: '图形推理' },
      details: [
        '元素组成相同：平移（方向、步数、循环/反弹）、旋转、翻转。',
        '元素组成相似：遍历、加减同异、黑白块运算（注意宫格数量与位置）。',
        '元素组成不同：先属性（轴对称/中心对称/对称轴数量方向、曲直、开闭），再数量（面、笔画/一笔画奇点、线、点、素）。',
        '空间立体图：六面体先排相对面，再用公共边、公共点和画边法核对；截面与三视图抓轮廓与切面规律。',
      ],
    },
    '05:定义判断': {
      key: '05:定义判断',
      mod: '05',
      type: '定义判断',
      signal: '给出一个或多个概念定义，问下列哪项属于或不属于该定义。',
      steps: '拆分主体、客体、方式手段、条件和目的结果要件；用最明确的主体或方式要件直接排除选项。',
      source: '粉笔《行测的思维》宋文涛判断',
      targetSec: 50,
      recCount: 20,
      drill: { m: '05', t: '定义判断' },
      details: [
        '多定义题先看提问问哪个定义，避免通读无关定义浪费时间。',
        '优先抓硬要件：主体（谁来做）、方式（通过什么手段）、条件（在什么前提下）。',
        '对比择优：若两个选项都似是而非，回头逐字比对定义中的限定定语和结果要件。',
      ],
    },
    '05:类比推理': {
      key: '05:类比推理',
      mod: '05',
      type: '类比推理',
      signal: '给出 2-3 个词组或填空式类比结构。',
      steps: '先横向定一级关系（语义、逻辑、语法），多项符合时再做词性、褒贬、主被动、必然或然和物理/化学变化等二级辨析。',
      source: '粉笔《行测的思维》宋文涛判断',
      targetSec: 30,
      recCount: 20,
      drill: { m: '05', t: '类比推理' },
      details: [
        '一级关系：语义（近反义、比喻象征）、逻辑（全同、并列矛盾/反对、种属、组成、交叉、功能/原材料/因果对应）、语法（主谓、动宾、偏正）。',
        '二级辨析：词性一致、感情色彩、命名方式、原材料物理变化还是化学变化、必然属性还是或然属性。',
        '造句法只作辅助，必须保证前后词序和逻辑方向完全一致。',
      ],
    },
    '05:翻译推理': {
      key: '05:翻译推理',
      mod: '05',
      type: '翻译推理',
      signal: '题干与选项出现如果那么、只有才、除非否则、所有有些、且或。',
      steps: '写出逻辑箭头（前推后、后推前），用逆否等价和摩根定律变形，再串联推理匹配选项。',
      source: '粉笔《行测的思维》宋文涛判断',
      targetSec: 55,
      recCount: 20,
      drill: { m: '05', t: '逻辑判断', k: '结论推出' },
      details: [
        '前推后：如果…那么…、只要…就…、所有…都…、为了…一定…。',
        '后推前：只有…才…、不…不…、除非…否则不…（除非 A 否则 B 译为 ¬B → A）。',
        '推理规则：肯前必肯后、否后必否前；否前肯后得不到必然结论。',
        '摩根定律：¬(A 且 B) = ¬A 或 ¬B；¬(A 或 B) = ¬A 且 ¬B。',
      ],
    },
    '05:削弱论证': {
      key: '05:削弱论证',
      mod: '05',
      type: '削弱论证',
      signal: '问最能质疑、削弱或反驳上述观点的一项。',
      steps: '先找论点（看问法与尾句）和论据；削弱优先看拆桥和直接否定论点，其次看否定论据与他因削弱，排除无关项。',
      source: '花生十三削弱加强体系 / 粉笔《行测的思维》宋文涛判断',
      targetSec: 55,
      recCount: 20,
      drill: { m: '05', t: '逻辑判断', k: '削弱质疑' },
      details: [
        '论点论据分离：先明确结论说什么、论据凭什么得出该结论。',
        '削弱力度排序：否定论点 / 拆桥（切断论据与论点联系） > 否定论据 / 因果倒置 > 另有他因。',
        '常见干扰：诉诸无知（尚未证明）、话题不一致、偷换论点主语。',
      ],
    },
    '05:加强论证': {
      key: '05:加强论证',
      mod: '05',
      type: '加强论证 / 前提假设',
      signal: '问最能支持、加强上述结论，或问论证成立所需的前提假设。',
      steps: '找论点与论据；前提题优先找搭桥（连接论据与论点不同概念）或必要条件，并用否定代入法验证；支持题兼看补充论据。',
      source: '花生十三削弱加强体系 / 粉笔《行测的思维》宋文涛判断',
      targetSec: 55,
      recCount: 20,
      drill: { m: '05', t: '逻辑判断', k: '加强支持' },
      details: [
        '搭桥识别：当论据与论点出现明显跳跃的不同概念时，直接找同时包含这两个概念的选项。',
        '否定代入法：把选项否定后放回题干，若原论证彻底不成立，该项即为必要前提。',
        '支持题无搭桥时，选解释原理、排除他因或补充正面实验/数据论据的选项。',
      ],
    },
    '05:逻辑其他': {
      key: '05:逻辑其他',
      mod: '05',
      type: '逻辑判断（解释 / 真假 / 日常结论）',
      signal: '问如何解释矛盾现象、谁说真话假话或由此可以推出什么。',
      steps: '原因解释需同时兼顾矛盾双方；真假推理先找矛盾关系再看其余；日常结论遵循从弱原则，排绝对词与无中生有。',
      source: '粉笔《行测的思维》宋文涛判断',
      targetSec: 55,
      recCount: 20,
      drill: { m: '05', t: '逻辑判断' },
      details: [
        '原因解释：找出题干中看似矛盾的两事实，正确选项必须能把两端同时说通，不能否定事实本身。',
        '真假推理：先找矛盾（必有一真一假），再绕开矛盾判断剩余陈述真假。',
        '日常结论：优先选可能、有些、往往等温和表述，排除绝对化和偷换概念项。',
      ],
    },

    // 三、资料分析
    '06:基期现期': {
      key: '06:基期现期',
      mod: '06',
      type: '基期 / 现期计算',
      signal: '问上一年或历史年份的量，或按当前增速推算下一年数值。',
      steps: '先看选项差距定截位（差距大截 2 位，小截 3 位）；基期 = 现期 / (1 + r)，|r| <= 5% 时用化除为乘快速估算。',
      source: '粉笔《行测的思维》唐宋/高照资料分析',
      targetSec: 50,
      recCount: 20,
      drill: { m: '06', t: '综合', k: '基期计算' },
      details: [
        '截位直除：选项首位不同截 2 位，首位相同且次位差 <= 2 截 3 位。',
        '化除为乘：当 |r| <= 5% 时，A / (1 + r) ≈ A × (1 - r)，A / (1 - r) ≈ A × (1 + r)。',
        '基期和差：先看现期和差与增长率方向做估算，排除明显越界选项再精算。',
      ],
    },
    '06:增长量': {
      key: '06:增长量',
      mod: '06',
      type: '增长量计算与比较',
      signal: '问增长了多少且选项带具体单位，或比较增长量大小。',
      steps: '算值用百化分（r ≈ 1/n，增长量 = 现期 / (n + 1)，减少量 = 现期 / (n - 1)）；比较看大大则大，一大一小比现期 × r。',
      source: '粉笔《行测的思维》高照资料 / 花生十三速算',
      targetSec: 50,
      recCount: 20,
      drill: { m: '06', t: '增长', k: '增长量计算' },
      details: [
        '熟记高频百化分：12.5%=1/8、14.3%=1/7、16.7%=1/6、11.1%=1/9、9.1%=1/11、8.3%=1/12。',
        '增长量比较：现期大且增速 r 大则增长量必大；一大一小且 r 相差不大时，直接比较 现期 × r。',
        '注意正负号：同比下降时分母为 n - 1，避免误用 n + 1。',
      ],
    },
    '06:增长率': {
      key: '06:增长率',
      mod: '06',
      type: '增长率（一般 / 间隔 / 混合 / 年均）',
      signal: '问增长了百分之几、增速比较、隔年增速、整体增速或年均增速。',
      steps: '一般用增长量 / 基期；间隔用 r1 + r2 + r1×r2；混合按整体居中且偏向基期大的一方；年均注意初期年份与代入估算。',
      source: '粉笔《行测的思维》唐宋/高照资料 / 花生十三体系',
      targetSec: 55,
      recCount: 20,
      drill: { m: '06', t: '增长', k: '一般增长率' },
      details: [
        '一般增长率：给现期与基期用 (现 - 基) / 基，给增长量用 增 / (现 - 增)。',
        '间隔增长率：R = r1 + r2 + r1 × r2，先算 r1 + r2 锁定范围，再看乘积项微调。',
        '混合增长率：整体增速介于两部分增速之间，且偏向基期量更大的一方，需要精确值时用线段法。',
        '年均增长率比较：年份差相同时直接比较 末期 / 初期 即可，无需开根号。',
      ],
    },
    '06:比重平均倍数': {
      key: '06:比重平均倍数',
      mod: '06',
      type: '比重 / 平均数 / 倍数',
      signal: '问占的比重、两期比重变化、平均每个、是几倍或多几倍。',
      steps: '现期直接截位直除；两期比重比较只看部分增速 a 与整体增速 b（a > b 上升）；两期比重差值通常小于 |a - b|；平均数增长率 = (a - b) / (1 + b)。',
      source: '粉笔《行测的思维》唐宋/高照资料分析',
      targetSec: 55,
      recCount: 20,
      drill: { m: '06', t: '比重' },
      details: [
        '两期比重升降：a > b 上升，a < b 下降，先据此排除一半选项。',
        '两期比重差值：(A/B) × (a - b) / (1 + a)，结果通常小于 |a - b|，常可直接秒选。',
        '两期平均数增长率：(a - b) / (1 + b)，注意问的是「平均数增长率（%）」还是「增长量（带单位）」。',
        '倍数陷阱：「是几倍」= A / B，「多几倍 / 增长了几倍」= A / B - 1。',
      ],
    },
    '06:综合分析': {
      key: '06:综合分析',
      mod: '06',
      type: '综合分析与数据查找',
      signal: '问以下说法正确/不能推出的是，或要求直接查表排序加减。',
      steps: '从好算的选项入手（通常优先看 D、C 中的直接找数、简单加减和两期比较），先排掉明显错项，最后再算复杂计算项。',
      source: '粉笔《行测的思维》资料分析',
      targetSec: 65,
      recCount: 20,
      drill: { m: '06', t: '综合', k: '综合分析（逐项验证）' },
      details: [
        '验证顺序：直接找数 / 趋势判断 > 简单加减 > 现期倍数比重 > 基期与复杂增长率。',
        '核对时间、单位和统计口径（累计 vs 当月、亿元 vs 万元、同比 vs 环比）。',
      ],
    },

    // 四、数量关系
    '04:工程问题': {
      key: '04:工程问题',
      mod: '04',
      type: '工程问题',
      signal: '出现甲乙合作、效率比、完成天数或进水排水。',
      steps: '给完工时间设总量为时间最小公倍数；给效率比直接按比值赋值效率；再按 工作总量 = 效率 × 时间 列式。',
      source: '粉笔《行测的思维》刘有珍/齐麟数量',
      targetSec: 65,
      recCount: 10,
      drill: { m: '04', t: '数学运算', k: '工程问题' },
      details: [
        '给定时间型：赋总量为各完工时间的最小公倍数，求出各主体效率后求解。',
        '效率制约型：直接按题目给出的效率比赋值（如甲乙效率比 3:2 则赋 3 和 2）。',
        '条件综合型：给出具体工作量或具体效率值时，设未知数列方程。',
      ],
    },
    '04:经济利润': {
      key: '04:经济利润',
      mod: '04',
      type: '经济利润',
      signal: '出现成本、售价、折扣、利润率、满减或分段计费。',
      steps: '无具体金额时赋成本或销量为 100 或 10；按利润 = 售价 - 成本、利润率 = 利润 / 成本列方程，分段计费按节点分段累加。',
      source: '粉笔《行测的思维》刘有珍/齐麟数量',
      targetSec: 65,
      recCount: 10,
      drill: { m: '04', t: '数学运算', k: '经济利润' },
      details: [
        '核心公式：利润 = 售价 - 成本；利润率 = 利润 / 成本；售价 = 成本 × (1 + 利润率)。',
        '打折销售：打八折即原价 × 0.8，总利润 = 单件利润 × 销量。',
        '分段计费：先画出分段临界点，逐段计算再求和。',
      ],
    },
    '04:行程问题': {
      key: '04:行程问题',
      mod: '04',
      type: '行程问题',
      signal: '出现速度、时间、相遇、追及、顺逆流或环形跑道。',
      steps: '先画线段图；相遇用 路程和 = 速度和 × 时间，追及用 路程差 = 速度差 × 时间；路程相同时优先用速时反比。',
      source: '粉笔《行测的思维》刘有珍/齐麟数量',
      targetSec: 75,
      recCount: 10,
      drill: { m: '04', t: '数学运算', k: '行程问题' },
      details: [
        '基础比例：路程一定时速度与时间成反比；时间一定时路程与速度成正比。',
        '流水行船：顺水速度 = 船速 + 水速，逆水速度 = 船速 - 水速。',
        '复杂多次相遇若 30 秒内未理清线段图，考场可先标记跳过。',
      ],
    },
    '04:容斥原理': {
      key: '04:容斥原理',
      mod: '04',
      type: '容斥原理',
      signal: '给出两类或三类群体数量及交集，求总人数或都不满足人数。',
      steps: '两集合直接套 A + B - A∩B = 总 - 都不；三集合区分标准型与非标准型套公式，条件不规则时画文氏图从最内层填数。',
      source: '粉笔《行测的思维》刘有珍/齐麟数量',
      targetSec: 60,
      recCount: 10,
      drill: { m: '04', t: '数学运算', k: '容斥原理' },
      details: [
        '两集合公式：A + B - A∩B = 总 - 都不。',
        '三集合标准型（给两两交集）：A + B + C - A∩B - B∩C - A∩C + A∩B∩C = 总 - 都不。',
        '三集合非标准型（给「只满足两项」）：A + B + C - 满足两项 - 2 × 满足三项 = 总 - 都不。',
      ],
    },
    '04:排列组合概率': {
      key: '04:排列组合概率',
      mod: '04',
      type: '排列组合与概率',
      signal: '问有多少种安排方式，或某事件发生的概率是多少。',
      steps: '分类相加、分步相乘；相邻用捆绑、不相邻用插空、相同元素分堆用隔板；古典概型 = 满足情况数 / 总情况数，正面繁琐时算对立面 1 - P。',
      source: '粉笔《行测的思维》刘有珍/齐麟数量',
      targetSec: 75,
      recCount: 10,
      drill: { m: '04', t: '数学运算', k: '排列组合' },
      details: [
        '先判有序无序：调换顺序结果不同用排列 A，相同用组合 C。',
        '常用技巧：相邻捆绑、不相邻插空、相同元素至少分 1 个用隔板法 C(n-1, m-1)。',
        '概率题若涉及「至少一个」，优先用 1 减去「一个都没有」的概率。',
      ],
    },
    '04:高频运算': {
      key: '04:高频运算',
      mod: '04',
      type: '数学运算（方程 / 几何 / 最值）',
      signal: '出现和差倍比、年龄、几何图形、最不利构造或数列周期。',
      steps: '优先用代入排除和倍数特性；和差倍比设中间量为未知数；最不利构造用「最倒霉情况 + 1」；几何先认特殊三角形与相似比。',
      source: '粉笔《行测的思维》刘有珍/齐麟数量',
      targetSec: 70,
      recCount: 10,
      drill: { m: '04', t: '数学运算' },
      details: [
        '代入排除：年龄、多位数、余数和选项信息充分题，直接代入选项比列方程更快。',
        '最值构造：出现「至少…才能保证…」用最不利构造；出现「最多/最少」且总和固定用数列构造。',
        '考场挑题：优先做方程、工程、经济、容斥和简单几何，复杂计数先跳过。',
      ],
    },

    // 五、政治理论与常识判断兜底
    '01:政治理论': {
      key: '01:政治理论',
      mod: '01',
      type: '政治理论',
      signal: '考查新思想、重要会议文件、马克思主义原理或时政表述。',
      steps: '锁定题干核心概念与文件出处，核对关键词是否被偷换（如主体、定位、首要任务、根本保证），靠日常积累快速作答不纠结。',
      source: '国家公务员局《2026 年度国考笔试大纲》政治理论模块',
      targetSec: 30,
      recCount: 20,
      drill: { m: '01' },
      details: [
        '高频设错：偷换定位词（首要任务、根本动力、本质要求、重要基础）、混淆主体职责。',
        '时间控制：会则直接选，陌生题 25 秒内按排除法果断作答，把时间留给资料和判断。',
      ],
    },
    '02:常识判断': {
      key: '02:常识判断',
      mod: '02',
      type: '常识判断',
      signal: '考查人文历史、科技生活、法律法规、经济或地理国情。',
      steps: '先排明显违背常识或表述绝对的选项，法律题核对主体与程序要件，科技历史题抓时代与原理关键词，控制单题在 30 秒内。',
      source: '国家公务员局《2026 年度国考笔试大纲》常识判断模块',
      targetSec: 30,
      recCount: 20,
      drill: { m: '02' },
      details: [
        '排除法优先：出现「完全、所有、唯一、禁止一切」等绝对表述的选项重点核查。',
        '错题只记核心结论词，不花大量时间背整段拓展背景。',
      ],
    },
  };

  /* ---------------- 题干文本清理与精准题型校正 ---------------- */
  function stripHtml(html) {
    return String(html || '')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&nbsp;/gi, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function stripTagsKeepSpace(html) {
    return String(html || '')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/p>/gi, '\n')
      .replace(/<[^>]+>/g, '');
  }

  function detectBlanks(rawHtml) {
    const raw = stripTagsKeepSpace(rawHtml);
    const hasUnderline = /_{2,}|—{2,}|＿{2,}/.test(raw);
    const hasSpaceBlank = /(?:&nbsp;|\u00a0|\u3000){2,}|(?:\u00a0[ \t]*){3,}| {4,}/.test(raw);
    // 排除末尾答题括号（如「下列说法正确的是（ ）。」），识别正文中的括号挖空
    const bodyWithoutTail = raw.replace(/[（(](?:\s|&nbsp;|\u00a0|\u3000)*[）)][。？?！!：:\s]*$/, '');
    const parenMatches = raw.match(/[（(](?:\s|&nbsp;|\u00a0|\u3000)+[）)]/g) || [];
    const hasMidParen = /[（(](?:\s|&nbsp;|\u00a0|\u3000)+[）)]/.test(bodyWithoutTail) || parenMatches.length >= 2;
    return {
      hasLongBlank: hasUnderline || hasSpaceBlank,
      hasMidParen,
      hasAnyBlank: hasUnderline || hasSpaceBlank || hasMidParen,
    };
  }

  function extractAsk(rawHtml) {
    const raw = stripTagsKeepSpace(rawHtml)
      .replace(/&nbsp;/gi, ' ')
      .replace(/[\u00a0\u3000]/g, ' ');
    const lines = raw.split(/\n+/).map(s => s.replace(/\s+/g, ' ').trim()).filter(Boolean);
    if (lines.length > 1) {
      const last = lines[lines.length - 1];
      if (last.length <= 65 && /[？?：:（）()]|最恰当|正确的|不正确的|主要|意在|标题|接下来|下文|推出|符合|态度|含义|指代|理解|排列|排序|语序/.test(last)) {
        return last;
      }
    }
    const flat = lines.join(' ');
    const parts = flat.split(/[。！？]/).map(s => s.trim()).filter(Boolean);
    const tail = parts.length ? parts[parts.length - 1] : flat;
    return tail.length <= 80 ? tail : flat.slice(-80);
  }

  function avgOptionLen(q) {
    if (!q || !Array.isArray(q.o) || !q.o.length) return 0;
    const lens = q.o.map(o => stripHtml(o).length);
    return lens.reduce((a, b) => a + b, 0) / lens.length;
  }

  function classifyFillLabel(q, rawK) {
    if (!q || !Array.isArray(q.o) || !q.o.length) return rawK || '逻辑填空';
    const tokens = [];
    for (const o of q.o) {
      const parts = stripHtml(o).split(/[\s、，,\/]+/).map(s => s.trim()).filter(Boolean);
      for (const p of parts) tokens.push(p);
    }
    if (!tokens.length) return rawK || '逻辑填空';
    const idiomCnt = tokens.filter(p => /^[\u4e00-\u9fa5]{4}$/.test(p)).length;
    const realCnt = tokens.filter(p => /^[\u4e00-\u9fa5]{1,3}$/.test(p)).length;
    if (idiomCnt === tokens.length) return '成语辨析';
    if (idiomCnt === 0 && realCnt > 0) return '实词辨析';
    // 混合时：不以四字成语为主则归为实词辨析，否则归为实词与成语综合辨析
    if (idiomCnt / tokens.length < 0.5) return '实词辨析';
    return '实词与成语综合辨析';
  }

  function detectQuestionType(q, fallback) {
    const mod = (q && q.m) || (fallback && fallback.m) || '';
    const rawT = (q && q.t) || (fallback && fallback.tp) || '';
    const rawK = (q && q.k && q.k !== 'none' ? q.k : '') || (fallback && Array.isArray(fallback.kp) && fallback.kp[0]) || rawT || '';
    const rawS = q ? String(q.s || '') : '';
    const stem = q ? stripHtml(rawS) : '';
    const ask = q ? extractAsk(rawS) : '';
    const blanks = q ? detectBlanks(rawS) : { hasLongBlank: false, hasMidParen: false, hasAnyBlank: false };
    const optAvg = q ? avgOptionLen(q) : 0;

    let methodKey = '';
    let label = rawK || rawT || MNAME_LOCAL[mod] || '未分类';

    if (mod === '03') {
      const circledCount = (stem.match(/[①②③④⑤⑥]/g) || []).length;
      const hasOrderAsk = /重新排列|语序最恰当|排列最恰当|排序/.test(ask);
      const hasFillSentenceAsk = /填入[划画]?横线(?:部分|处)?最恰当/.test(ask) && !/依次填入/.test(ask);
      const hasFillWordAsk = /依次填入|填入[划画]?横线(?:部分|处)|填入括号内/.test(ask);

      if (circledCount >= 3 && hasOrderAsk) {
        methodKey = '03:语句排序';
        label = '语句排序';
      } else if (blanks.hasAnyBlank && hasFillSentenceAsk && optAvg >= 10) {
        methodKey = '03:语句填空';
        label = '语句填空';
      } else if (
        (blanks.hasLongBlank && (hasFillWordAsk || (optAvg > 0 && optAvg < 12))) ||
        (blanks.hasMidParen && (hasFillWordAsk || rawT === '逻辑填空' || (optAvg > 0 && optAvg < 12)))
      ) {
        methodKey = '03:逻辑填空';
        label = classifyFillLabel(q, rawK);
      } else if (/可以推出|下列说法.*(正确|不正确|有误|错误)|以下.*(符合|不符合)文意|未提及|相符的是|不相符的是/.test(ask)) {
        methodKey = '03:细节判断';
        label = '细节判断';
      } else if (/标题/.test(ask)) {
        methodKey = '03:标题填入';
        label = '标题填入';
      } else if (/接下来最有可能|下文最可能|紧接着/.test(ask)) {
        methodKey = '03:接语选择';
        label = '接语选择';
      } else if (/主要(说明|强调|阐述|介绍|讲|谈|论述)|意在(说明|强调|告诉|表明)|主旨|核心观点|最能概括|告诉我们/.test(ask)) {
        methodKey = '03:中心理解';
        label = '中心理解';
      } else if (/态度|看法|立场/.test(ask)) {
        methodKey = '03:态度词句';
        label = '态度观点';
      } else if (/含义|指代|理解正确/.test(ask)) {
        methodKey = '03:态度词句';
        label = '词句理解';
      } else {
        // 无题干或未命中提问关键词时按原始标签归类
        if (/排序/.test(rawK)) { methodKey = '03:语句排序'; label = '语句排序'; }
        else if (/语句填空/.test(rawK)) { methodKey = '03:语句填空'; label = '语句填空'; }
        else if (/逻辑填空|实词|成语/.test(rawK) || rawT === '逻辑填空') {
          methodKey = '03:逻辑填空';
          label = q ? classifyFillLabel(q, rawK) : (rawK || '逻辑填空');
        }
        else if (/细节/.test(rawK)) { methodKey = '03:细节判断'; label = '细节判断'; }
        else if (/标题/.test(rawK)) { methodKey = '03:标题填入'; label = '标题填入'; }
        else if (/下文|接语/.test(rawK)) { methodKey = '03:接语选择'; label = '接语选择'; }
        else if (/态度|词句/.test(rawK)) { methodKey = '03:态度词句'; label = rawK; }
        else { methodKey = '03:中心理解'; label = rawK || '中心理解'; }
      }
    } else if (mod === '05') {
      if (rawT === '图形推理' || /图形|六面体|三视图|截面|拼合|空间重构/.test(rawK)) {
        methodKey = '05:图形推理';
        label = rawK && rawK !== '图形推理' ? rawK : '图形推理';
      } else if (rawT === '定义判断' || /定义判断/.test(rawK)) {
        methodKey = '05:定义判断';
        label = '定义判断';
      } else if (rawT === '类比推理' || /类比推理/.test(rawK)) {
        methodKey = '05:类比推理';
        label = '类比推理';
      } else if (/削弱|质疑|反驳/.test(stem) || /削弱|质疑/.test(rawK)) {
        methodKey = '05:削弱论证';
        label = '削弱质疑';
      } else if (/前提|假设/.test(stem) || /前提|假设/.test(rawK)) {
        methodKey = '05:加强论证';
        label = '前提假设';
      } else if (/支持|加强/.test(stem) || /加强|支持/.test(rawK)) {
        methodKey = '05:加强论证';
        label = '加强支持';
      } else if (/如果.*那么|只有.*才|除非.*否则|所有.*都/.test(stem) && /可以推出|必然为真|一定为真/.test(stem)) {
        methodKey = '05:翻译推理';
        label = '翻译推理';
      } else if (/解释/.test(stem) || /原因解释/.test(rawK)) {
        methodKey = '05:逻辑其他';
        label = '原因解释';
      } else if (/真假|只有一句为真|只有一句为假|只有一人说/.test(stem) || /真假/.test(rawK)) {
        methodKey = '05:逻辑其他';
        label = '真假推理';
      } else if (/结论推出/.test(rawK)) {
        methodKey = '05:翻译推理';
        label = '结论推出';
      } else {
        methodKey = '05:逻辑其他';
        label = rawK || rawT || '逻辑判断';
      }
    } else if (mod === '06') {
      const kStr = rawK + ' ' + rawT;
      if (/比重|平均数|倍数|比值/.test(kStr) || /比重|平均|几倍/.test(stem)) {
        methodKey = '06:比重平均倍数';
        label = rawK || '比重/平均数/倍数';
      } else if (/增长量/.test(kStr) || /增长了多少|同比增加.*(万|亿|吨|人|元|个)/.test(stem)) {
        methodKey = '06:增长量';
        label = rawK || '增长量';
      } else if (/增长率|增速|增幅|增率/.test(kStr) || /增长了百分之|增速|增长率/.test(stem)) {
        methodKey = '06:增长率';
        label = rawK || '增长率';
      } else if (/基期|现期计算|现期量|现期追赶/.test(kStr)) {
        methodKey = '06:基期现期';
        label = rawK || '基期/现期计算';
      } else {
        methodKey = '06:综合分析';
        label = rawK || '综合分析';
      }
    } else if (mod === '04') {
      if (/工程/.test(rawK) || /甲乙合作|单独完成|工作效率/.test(stem)) {
        methodKey = '04:工程问题';
        label = '工程问题';
      } else if (/经济利润/.test(rawK) || /成本|售价|利润率|打[一二三四五六七八九]折/.test(stem)) {
        methodKey = '04:经济利润';
        label = '经济利润';
      } else if (/行程/.test(rawK) || /相遇|追及|顺流|逆流|千米\/小时/.test(stem)) {
        methodKey = '04:行程问题';
        label = '行程问题';
      } else if (/容斥/.test(rawK) || /既.*又.*都不|两项都|三项都/.test(stem)) {
        methodKey = '04:容斥原理';
        label = '容斥原理';
      } else if (/排列组合|概率/.test(rawK) || /多少种.*方式|概率是|概率为/.test(stem)) {
        methodKey = '04:排列组合概率';
        label = /概率/.test(rawK) || /概率/.test(stem) ? '概率问题' : '排列组合';
      } else {
        methodKey = '04:高频运算';
        label = rawK || '数学运算';
      }
    } else if (mod === '01') {
      methodKey = '01:政治理论';
      label = rawK || rawT || '政治理论';
    } else {
      methodKey = '02:常识判断';
      label = rawK || rawT || '常识判断';
    }

    const method = METHODS[methodKey] || METHODS['02:常识判断'];
    const corrected = !!(q && rawK && label && rawK !== label && !(rawK === '下文推断' && label === '接语选择') && !(rawK === '图形规律' && label === '图形推理'));
    return { method, methodKey, label, rawLabel: rawK, corrected };
  }

  /* ---------------- 日期与自然周/月工具 ---------------- */
  function toDayKey(date) {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, '0');
    const d = String(date.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  function parseDayKey(key) {
    const [y, m, d] = String(key).split('-').map(Number);
    return new Date(y, (m || 1) - 1, d || 1);
  }

  function weekStartKey(dayStr) {
    const d = parseDayKey(dayStr);
    const wd = (d.getDay() + 6) % 7; // 周一 = 0, 周日 = 6
    d.setDate(d.getDate() - wd);
    return toDayKey(d);
  }

  function monthKey(dayStr) {
    return String(dayStr || '').slice(0, 7);
  }

  function periodKeyOf(dayStr, mode) {
    if (!dayStr) return '';
    if (mode === 'week') return weekStartKey(dayStr);
    if (mode === 'month') return monthKey(dayStr);
    return dayStr;
  }

  function shiftPeriodKey(key, mode, delta) {
    if (mode === 'day') {
      const d = parseDayKey(key);
      d.setDate(d.getDate() + delta);
      return toDayKey(d);
    }
    if (mode === 'week') {
      const d = parseDayKey(key);
      d.setDate(d.getDate() + delta * 7);
      return toDayKey(d);
    }
    const [y, m] = key.split('-').map(Number);
    const d = new Date(y, (m - 1) + delta, 1);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  }

  function formatPeriodLabel(key, mode) {
    if (!key) return '无记录';
    if (mode === 'day') {
      const d = parseDayKey(key);
      const wk = ['日', '一', '二', '三', '四', '五', '六'][d.getDay()];
      return `${key}（周${wk}）`;
    }
    if (mode === 'week') {
      const s = parseDayKey(key);
      const e = new Date(s);
      e.setDate(s.getDate() + 6);
      const fmtMd = dt => `${dt.getMonth() + 1}/${dt.getDate()}`;
      return `${s.getFullYear()} 年 ${fmtMd(s)} - ${fmtMd(e)}`;
    }
    const [y, m] = key.split('-').map(Number);
    return `${y} 年 ${m} 月`;
  }

  function formatShortDuration(sec) {
    const s = Math.max(0, Math.round(Number(sec) || 0));
    if (s >= 3600) {
      const h = Math.floor(s / 3600);
      const m = Math.floor((s % 3600) / 60);
      return `${h} 小时 ${m} 分`;
    }
    if (s >= 60) {
      const m = Math.floor(s / 60);
      const rem = s % 60;
      return rem ? `${m} 分 ${rem} 秒` : `${m} 分`;
    }
    return `${s} 秒`;
  }

  /* ---------------- 记录采集（合并 log 与历史中的跳过题） ---------------- */
  function collectAllEntries(storeData) {
    const logs = Array.isArray(storeData.log) ? storeData.log : [];
    const drillHistory = Array.isArray(storeData.drillHistory) ? storeData.drillHistory : [];
    const paperHistory = Array.isArray(storeData.paperHistory) ? storeData.paperHistory : [];
    const wrongMap = storeData.wrong && typeof storeData.wrong === 'object' ? storeData.wrong : {};

    const entries = [];
    const answeredDayLoc = new Set();

    for (const r of logs) {
      if (!r || typeof r !== 'object') continue;
      const ts = Number(r.ts != null ? r.ts : r.t) || 0;
      const d = r.d || (ts ? toDayKey(new Date(ts)) : '');
      if (!d) continue;
      const id = r.qid != null ? Number(r.qid) : (r.id != null ? Number(r.id) : null);
      const loc = r.loc != null && Number.isFinite(Number(r.loc)) ? Number(r.loc) : (id != null && wrongMap[id] && wrongMap[id].loc != null ? Number(wrongMap[id].loc) : null);
      const sec = typeof r.sec === 'number' && Number.isFinite(r.sec) && r.sec >= 0 ? Math.round(r.sec) : null;
      const pick = r.pick ? String(r.pick) : '';
      const skipped = !r.ok && r.skipped === true;
      entries.push({
        id,
        loc,
        m: r.m || '',
        tp: r.tp || '',
        kp: Array.isArray(r.kp) ? r.kp : (r.kp ? [r.kp] : []),
        pick,
        ans: r.ans ? String(r.ans) : '',
        ok: !!r.ok,
        skipped,
        sec,
        mode: r.mode || 'drill',
        pid: r.pid != null ? r.pid : null,
        d,
        ts,
      });
      if (loc != null) answeredDayLoc.add(`${d}|${loc}`);
    }

    // 从已完成专项与套卷历史中提取 res[i] === '-' 的跳过题
    const histories = [
      ...drillHistory.map(e => ({ ...e, _kind: 'drill' })),
      ...paperHistory.map(e => ({ ...e, _kind: 'paper' })),
    ];
    const skippedSeen = new Set();
    for (const h of histories) {
      if (!h || !h.res || !Array.isArray(h.locs) || !h.ts) continue;
      const d = toDayKey(new Date(Number(h.ts)));
      const secs = String(h.secs || '').split(',');
      for (let i = 0; i < h.locs.length; i++) {
        if (h.res[i] !== '-') continue;
        const loc = Number(h.locs[i]);
        if (!Number.isFinite(loc)) continue;
        const dedupeKey = `${h.ts}|${loc}`;
        if (skippedSeen.has(dedupeKey) || answeredDayLoc.has(`${d}|${loc}`)) continue;
        skippedSeen.add(dedupeKey);
        const secVal = Number(secs[i]);
        entries.push({
          id: null,
          loc,
          m: '',
          tp: '',
          kp: [],
          pick: '',
          ans: '',
          ok: false,
          skipped: true,
          sec: Number.isFinite(secVal) && secVal > 0 ? Math.round(secVal) : null,
          mode: h._kind,
          pid: h.pid != null ? h.pid : null,
          sourceTitle: h.title || '',
          d,
          ts: Number(h.ts) || 0,
        });
      }
    }

    entries.sort((a, b) => (b.ts || 0) - (a.ts || 0));
    return entries;
  }

  function listAvailablePeriods(entries, mode) {
    const set = new Set();
    for (const e of entries) {
      const k = periodKeyOf(e.d, mode);
      if (k) set.add(k);
    }
    return [...set].sort((a, b) => b.localeCompare(a));
  }

  /* ---------------- 周期统计与薄弱点分析 ---------------- */
  function summarizeMetrics(list) {
    let total = 0, answered = 0, skipped = 0, correct = 0;
    let totalSec = 0, secCnt = 0;
    let answeredSec = 0, answeredSecCnt = 0;
    for (const e of list) {
      total++;
      const hasSec = typeof e.sec === 'number' && Number.isFinite(e.sec) && e.sec >= 0;
      if (hasSec) {
        totalSec += e.sec;
        secCnt++;
      }
      if (e.skipped) {
        skipped++;
      } else {
        answered++;
        if (e.ok) correct++;
        if (hasSec) {
          answeredSec += e.sec;
          answeredSecCnt++;
        }
      }
    }
    const accuracy = answered ? Math.round((correct / answered) * 100) : null;
    const avgSec = answered > 0 && answeredSecCnt > 0 ? Math.round(answeredSec / answered) : null;
    return { total, answered, skipped, correct, wrong: answered - correct, accuracy, avgSec, totalSec, answeredSec, secCnt, answeredSecCnt };
  }

  function buildRhythm(list, mode, periodKey) {
    if (mode === 'day') {
      const byMod = new Map();
      for (const e of list) {
        const m = e.m || '00';
        const cur = byMod.get(m) || { key: m, label: MNAME_LOCAL[m] || '其他', total: 0, answered: 0, correct: 0, color: null };
        cur.total++;
        if (!e.skipped) {
          cur.answered++;
          if (e.ok) cur.correct++;
        }
        byMod.set(m, cur);
      }
      return {
        title: '当日模块分布',
        subtitle: '各模块题量与正确率',
        kind: 'mod',
        bars: [...byMod.values()].sort((a, b) => b.total - a.total),
      };
    }

    if (mode === 'week') {
      const start = parseDayKey(periodKey);
      const labels = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];
      const map = new Map();
      const bars = [];
      for (let i = 0; i < 7; i++) {
        const dt = new Date(start);
        dt.setDate(start.getDate() + i);
        const k = toDayKey(dt);
        const b = { key: k, label: labels[i], sub: `${dt.getMonth() + 1}/${dt.getDate()}`, total: 0, answered: 0, correct: 0 };
        map.set(k, b);
        bars.push(b);
      }
      for (const e of list) {
        const b = map.get(e.d);
        if (!b) continue;
        b.total++;
        if (!e.skipped) {
          b.answered++;
          if (e.ok) b.correct++;
        }
      }
      return {
        title: '本周做题节奏',
        subtitle: '周一至周日每日题量与正确率',
        kind: 'time',
        bars,
      };
    }

    // 月视图：按自然周分段
    const [y, m] = periodKey.split('-').map(Number);
    const daysInMonth = new Date(y, m, 0).getDate();
    const weeks = [];
    let d = 1;
    let wIdx = 1;
    while (d <= daysInMonth) {
      const dt = new Date(y, m - 1, d);
      const wd = (dt.getDay() + 6) % 7;
      const end = Math.min(daysInMonth, d + (6 - wd));
      weeks.push({
        key: `w${wIdx}`,
        startDay: d,
        endDay: end,
        label: `第 ${wIdx} 周`,
        sub: `${m}/${d}-${m}/${end}`,
        total: 0,
        answered: 0,
        correct: 0,
      });
      d = end + 1;
      wIdx++;
    }
    for (const e of list) {
      const dayNum = Number(String(e.d).slice(8, 10));
      const w = weeks.find(x => dayNum >= x.startDay && dayNum <= x.endDay);
      if (!w) continue;
      w.total++;
      if (!e.skipped) {
        w.answered++;
        if (e.ok) w.correct++;
      }
    }
    return {
      title: '本月做题节奏',
      subtitle: '按自然周统计题量与正确率',
      kind: 'time',
      bars: weeks,
    };
  }

  function buildDrillHref(method, mod, label) {
    const params = new URLSearchParams();
    const drill = (method && method.drill) || {};
    const m = drill.m || mod;
    if (m) params.set('m', m);
    if (drill.t) params.set('t', drill.t);
    if (drill.k) params.set('k', drill.k);
    else if (label && drill.t && label !== drill.t && !/[\/（）]/.test(label)) {
      // 仅当已知考点名直接可用时传入
      const knownKps = new Set([
        '实词辨析', '成语辨析', '实词与成语综合辨析', '中心理解', '细节判断', '标题填入',
        '语句排序', '语句填空', '下文推断', '态度观点', '词句理解', '削弱质疑', '加强支持',
        '前提假设', '结论推出', '原因解释', '真假推理', '基期计算', '现期计算', '增长量计算',
        '增长量比较', '一般增长率', '间隔增长率', '混合增长率', '年均增长率', '现期比重',
        '基期比重', '两期比重', '现期平均数', '工程问题', '经济利润', '行程问题', '容斥原理',
        '排列组合', '概率问题', '几何问题', '最值问题', '和差倍比',
      ]);
      if (knownKps.has(label)) params.set('k', label);
    }
    const n = method && method.recCount ? method.recCount : 20;
    params.set('n', String(n));
    return '#/drill?' + params.toString();
  }

  function buildPeriodReport({ entries, mode, periodKey, qByLoc, wrongMap }) {
    const periodEntries = entries.filter(e => periodKeyOf(e.d, mode) === periodKey);
    const periods = listAvailablePeriods(entries, mode);
    const prevKey = periods.find(k => k < periodKey) || null;
    const prevEntries = prevKey ? entries.filter(e => periodKeyOf(e.d, mode) === prevKey) : [];

    // 结合题目对象补全模块、答案、题型校正
    const enriched = periodEntries.map((e, idx) => {
      const q = e.loc != null ? qByLoc.get(e.loc) : null;
      const m = e.m || (q && q.m) || '';
      const det = detectQuestionType(q, { ...e, m });
      const id = e.id != null ? e.id : (q ? q.id : null);
      const ans = e.ans || (q ? q.a : '');
      const wRec = id != null && wrongMap ? wrongMap[String(id)] : null;
      return {
        ...e,
        _idx: idx,
        id,
        m,
        ans,
        q,
        det,
        wrongCount: wRec ? Number(wRec.n) || 1 : (e.ok ? 0 : 1),
      };
    });

    const metrics = summarizeMetrics(enriched);
    const prevMetrics = prevKey ? summarizeMetrics(prevEntries) : null;
    const rhythm = buildRhythm(enriched, mode, periodKey);

    // 按子题型（methodKey + label 合并到方法论层级）汇总薄弱点
    const groupMap = new Map();
    const wrongIdSeen = new Map();
    for (const item of enriched) {
      if (!item.ok && item.id != null) {
        wrongIdSeen.set(item.id, (wrongIdSeen.get(item.id) || 0) + 1);
      }
      const gk = item.det.methodKey;
      let g = groupMap.get(gk);
      if (!g) {
        g = {
          key: gk,
          mod: item.m || item.det.method.mod,
          modName: MNAME_LOCAL[item.m || item.det.method.mod] || '其他',
          type: item.det.method.type,
          method: item.det.method,
          subLabels: new Map(),
          total: 0,
          answered: 0,
          correct: 0,
          wrong: 0,
          skipped: 0,
          secSum: 0,
          secCnt: 0,
          repeatWrong: 0,
        };
        groupMap.set(gk, g);
      }
      g.total++;
      if (item.det.label) g.subLabels.set(item.det.label, (g.subLabels.get(item.det.label) || 0) + 1);
      if (item.skipped) {
        g.skipped++;
      } else {
        g.answered++;
        if (item.ok) g.correct++;
        else g.wrong++;
        if (typeof item.sec === 'number' && Number.isFinite(item.sec) && item.sec >= 0) {
          g.secSum += item.sec;
          g.secCnt++;
        }
      }
      if (!item.ok && item.wrongCount >= 2) g.repeatWrong++;
    }

    const weaknesses = [...groupMap.values()].map(g => {
      const accuracy = g.answered ? Math.round((g.correct / g.answered) * 100) : 0;
      const avgSec = g.answered > 0 && g.secCnt > 0 ? Math.round(g.secSum / g.answered) : null;
      const targetSec = g.method.targetSec || 50;
      const errRate = g.total ? (g.wrong + g.skipped) / g.total : 0;
      const timePenalty = avgSec != null && avgSec > targetSec ? Math.min(35, ((avgSec - targetSec) / targetSec) * 25) : 0;
      const volumeWeight = Math.min(18, (g.wrong + g.skipped) * 4);
      const repeatPenalty = Math.min(20, g.repeatWrong * 6);
      const weakScore = Math.round(errRate * 100 + timePenalty + volumeWeight + repeatPenalty);
      const topLabel = [...g.subLabels.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || g.type;
      const flags = [];
      if (g.answered > 0 && accuracy < 65) flags.push('低正确率');
      if (g.skipped > 0) flags.push(`跳过 ${g.skipped} 题`);
      if (avgSec != null && avgSec > targetSec + 10) flags.push('耗时偏高');
      if (g.repeatWrong > 0) flags.push(`反复出错 ${g.repeatWrong} 题`);
      return {
        ...g,
        topLabel,
        accuracy,
        avgSec,
        targetSec,
        weakScore,
        flags,
        drillHref: buildDrillHref(g.method, g.mod, topLabel),
      };
    }).sort((a, b) => b.weakScore - a.weakScore || (b.wrong + b.skipped) - (a.wrong + a.skipped));

    // 生成针对性练习建议（只选真正有错题、跳过题或耗时偏高的题型）
    const needPractice = weaknesses.filter(w => w.wrong > 0 || w.skipped > 0 || (w.avgSec != null && w.avgSec > w.targetSec + 10));
    const suggestions = needPractice.slice(0, 4).map(w => {
      const evidenceParts = [];
      if (w.answered > 0) evidenceParts.push(`正确率 ${w.accuracy}%（${w.correct}/${w.answered}）`);
      if (w.skipped > 0) evidenceParts.push(`跳过 ${w.skipped} 题`);
      if (w.avgSec != null) evidenceParts.push(`单题均时 ${w.avgSec} 秒`);
      if (w.repeatWrong > 0) evidenceParts.push(`${w.repeatWrong} 题反复出错`);
      const recN = w.method.recCount || 20;
      return {
        key: w.key,
        mod: w.mod,
        modName: w.modName,
        type: w.type,
        evidence: evidenceParts.join('，'),
        plan: `建议专项练习 ${recN} 题，单题目标 ${w.targetSec} 秒以内。`,
        steps: w.method.steps,
        source: w.method.source,
        drillHref: w.drillHref,
        flags: w.flags,
      };
    });

    // 错题与跳过题列表
    const reviewItems = enriched.filter(x => !x.ok || x.skipped);

    return {
      mode,
      periodKey,
      periodLabel: formatPeriodLabel(periodKey, mode),
      prevKey,
      prevLabel: prevKey ? formatPeriodLabel(prevKey, mode) : null,
      metrics,
      prevMetrics,
      rhythm,
      weaknesses,
      suggestions,
      reviewItems,
      periods,
    };
  }

  global.AIAnalysis = {
    METHODS,
    detectQuestionType,
    collectAllEntries,
    listAvailablePeriods,
    periodKeyOf,
    shiftPeriodKey,
    formatPeriodLabel,
    formatShortDuration,
    buildPeriodReport,
    stripHtml,
  };
})(typeof window !== 'undefined' ? window : globalThis);
