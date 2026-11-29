// 课件生成管线：策划 → 生图 → 图层拆分 → 写知识卡 → 压缩图片。
// 每一步都把进度写回 lesson.json，老师端页面靠轮询它显示进度。
import path from 'node:path';
import { chatJSON, CARD_MODEL } from './ark.mjs';
import { splitLayers, packLayers, previewDataUrl, drawTo } from './images.mjs';
import { processSteps } from './process.mjs';
import { labelSteps } from './label.mjs';

// 各学科的教学特点。三段要求分别附在“策划 / 知识卡 / 分类”的请求后面，优先级高于通用要求。
export const SUBJECTS = {
  科学: {
    plan: '对象是与主题知识点直接相关的生物、物体或现象，画面是它们所在的真实环境。',
    card: 'fact 讲它的结构、习性或作用中与主题最相关的一点。',
    sort: '按课程标准里的科学概念分类（如植物/动物、生产者/消费者、导体/绝缘体）。',
  },
  语文: {
    plan: '场景取材于老师指定的课文、古诗或成语，对象是其中出现的意象和事物，画面要有诗文描写的意境和季节感。',
    card: 'fact 写与它相关的语文知识：原诗文中写到它的那一句（必须是原文，没有把握就不要引用，改写它的象征含义或常用搭配）；clue 用生动的描写性语言，可以用比喻或拟人。',
    sort: '按语文角度分类（如动景/静景、所属季节、出自哪一首诗），不要按生物学分类。',
  },
  英语: {
    plan: '对象是适合该年级词汇量的常见具体名词，彼此外形差别明显，一眼就能认出。imagePrompt 仍用中文写，画面中不能出现任何文字。',
    card: 'name 用英文单词或短语（小写，不超过 3 个词）；fact 的格式是“一句该年级能读懂的简单英文例句（中文翻译）”；clue 用一两句简单英文描述它，不出现它的名称。',
    sort: 'question 用“简单英文（中文）”的形式；categories 用英文单词；reason 用一句简单英文。',
  },
  数学: {
    plan: '对象是形状特征非常明显的生活物品，每个物品对应一种要学习的图形或数学概念，各种图形都要有，造型规整不变形。',
    card: 'name 是物品名称；fact 说明它是什么图形以及这种图形的特征（面、棱、顶点、是否能滚动等），数据必须准确；clue 只描述图形特征，不出现物品名。',
    sort: '按图形种类分类（如长方体/圆柱/球/圆锥），类别名用图形名称。',
  },
  物理: {
    plan: '对象是能体现主题物理原理的器材或生活用品，每个对象单独、完整地摆放，结构画得规范清楚，能看出受力或工作方式。',
    card: 'fact 说明它用到的物理原理或工作方式，表述严谨；clue 描述它的用途或工作特点。',
    sort: '按物理概念分类（如省力杠杆/费力杠杆/等臂杠杆、导体/绝缘体、光源/非光源）。',
  },
  化学: {
    plan: '对象是与主题相关的实验仪器或物质，每个仪器单独、完整地摆放在实验台上，不要组装在一起，结构画得规范。',
    card: 'fact 说明它的用途和一条使用注意事项，表述严谨；clue 描述它的外形或用途。',
    sort: '按化学实验的角度分类（如可直接加热/垫石棉网加热/不能加热，或反应容器/计量仪器/夹持仪器）。',
  },
  地理: {
    plan: '对象是主题涉及的地理事物（天体、地貌、气候现象、地标等），相对大小和主要外观特征要符合事实。',
    card: 'fact 讲它最重要的一个地理特征，涉及的数据必须准确，没有把握就不写具体数字。',
    sort: '按地理概念分类（如类地行星/巨行星、内力作用/外力作用形成的地貌）。',
  },
  历史: {
    plan: '对象是主题所处时代的器物、人物、建筑或交通工具，样式必须符合那个时代，不能出现后世才有的事物。',
    card: 'fact 讲它的历史作用或意义，年代和史实必须准确，没有把握的细节不要写。',
    sort: '按历史角度分类（如所属朝代、用途、传入/传出）。',
  },
  音乐: {
    plan: '对象是主题涉及的乐器，每件乐器单独、完整地陈列，形制画得准确，能看出演奏方式。',
    card: 'fact 讲它的发声方式或音色特点；clue 描述它的外形和演奏方式。',
    sort: '按演奏方式分类（如吹奏/拉弦/弹拨/打击）。',
  },
};

// 每次请求模型时都带上的课件基本信息。
function brief(lesson, part) {
  const subject = SUBJECTS[lesson.subject] ? lesson.subject : '科学';
  return `学科：${subject}\n主题：${lesson.topic}\n年级：${lesson.grade}\n本学科的特别要求（与通用要求冲突时以这里为准）：${SUBJECTS[subject][part]}`;
}

const PLAN_SYSTEM = `你是中小学课件的插画策划。根据老师给的主题和年级，策划一张用于互动课件的场景插画。
只输出一个 JSON 对象，不要输出其他内容：
{
  "title": "课件标题，12 字以内",
  "intro": "给学生看的一句话导语，30 字以内",
  "objects": ["对象1", "对象2", ...],
  "imagePrompt": "给图片生成模型的中文提示词"
}
要求：
- objects 是场景里要学习的具体事物（动物、植物、器物、人物、设备等），数量严格等于老师要求的数量，名称互不相同，都与主题的知识点相关，知识上准确。
- imagePrompt 必须：16:9 横版；儿童科普插画，扁平卡通风格，色彩明快；逐一写出 objects 里的每个对象及其大致位置；每个对象完整可见、互不重叠、互不遮挡、大小适中、分散在画面各处；每个对象带白色细描边；背景简洁完整；画面中不出现任何文字、标签、数字和水印。`;

const CARD_SYSTEM = `你是中小学老师，正在为互动课件写知识卡。老师会给你课件主题、年级、场景图，以及从场景图拆出来的图层列表（每个图层有 id、模型自动起的名称和描述）。
只输出一个 JSON 对象，不要输出其他内容：
{
  "layers": [
    { "id": 1, "isObject": true, "inAir": false, "name": "简短中文名", "fact": "知识点", "clue": "线索" }
  ]
}
要求：
- 每个图层都要有一条，id 与输入一致。
- isObject：这个图层是否是一个值得学习的完整事物。背景碎片、装饰、无意义的局部填 false（此时其余字段可为空字符串）。
- inAir：它在画面里是否悬在空中、不接触地面或水面（飞着的鸟和昆虫、太阳、云、气球、风筝填 true；远处的建筑、山、树即使位置靠上也填 false）。
- name：6 字以内的规范中文名称（学科要求另有规定时以学科要求为准）。
- fact：与课件主题相关、适合该年级的一条知识，40 字以内，必须科学、准确，不确定的内容不要写。
- clue：用于“找一找”游戏的线索，描述它的特征或作用，30 字以内，不能出现 name 里的字。`;

const SORT_SYSTEM = `你是中小学老师，正在为互动课件设计一个“拖拽分类”活动。老师会给你课件主题、年级和场景里的对象列表。
请选一个与主题知识点最相关、适合该年级的分类角度，把所有对象分到 2–4 个类别里。
只输出一个 JSON 对象，不要输出其他内容：
{
  "question": "给学生的分类任务，20 字以内，例如：它们是植物还是动物？",
  "categories": ["类别1", "类别2"],
  "items": [ { "id": 1, "category": "类别1", "reason": "理由" } ]
}
要求：
- 类别 2–4 个，名称 6 字以内，互不重叠，每个类别至少有 2 个对象；分类标准必须科学、准确、没有争议。
- 每个对象都要有一条，id 与输入一致，category 必须是 categories 里的原文。
- reason：一句话说明它为什么属于这一类，25 字以内，适合该年级理解。`;

// 为课件生成分类活动的数据。模型给出的分类不合格时，把不合格的原因告诉它再试，最多 3 次；
// 仍不合格就返回 false，课件不显示这个玩法。
export async function classifyLesson(lesson) {
  const objects = lesson.layers.filter((l) => l.isObject);
  const request = `${brief(lesson, 'sort')}\n对象列表：${JSON.stringify(
    objects.map((l) => ({ id: l.id, name: l.name, description: l.rawDescription })),
  )}`;
  let problem = '';
  for (let attempt = 0; attempt < 3; attempt++) {
    const out = await chatJSON(
      SORT_SYSTEM,
      problem ? `${request}\n\n你上一次给出的分类不合格：${problem}请换一个分类角度或合并类别后重新输出。` : request,
      CARD_MODEL,
    );
    const categories = Array.isArray(out.categories) ? [...new Set(out.categories.map(String))] : [];
    const items = Array.isArray(out.items) ? out.items : [];
    const assigned = objects.map((l) => items.find((x) => Number(x.id) === l.id));
    const sizeOf = (c) => assigned.filter((x) => x?.category === c).length;

    if (categories.length < 2 || categories.length > 4) problem = `类别有 ${categories.length} 个，必须是 2–4 个。`;
    else if (!assigned.every((x) => x && categories.includes(x.category))) problem = '有对象没有分类，或它的 category 不在 categories 里。';
    else if (categories.some((c) => sizeOf(c) < 2)) problem = `类别「${categories.find((c) => sizeOf(c) < 2)}」里不足 2 个对象，每个类别至少要有 2 个。`;
    else {
      objects.forEach((l, i) => {
        l.category = assigned[i].category;
        l.reason = String(assigned[i].reason || '');
      });
      lesson.sort = { question: String(out.question || '把它们分分类'), categories };
      return true;
    }
  }
  return false;
}

// 三类课件。每一类是一组按顺序执行的步骤。
export const TYPES = {
  scene: { label: '互动场景', counts: [8, 12, 16, 20, 24, 30], unit: '个对象', steps: sceneSteps },
  label: { label: '图解标签', counts: [6, 8, 10], unit: '个标签', steps: labelSteps },
  process: { label: '过程时间轴', counts: [4, 5, 6], unit: '步', steps: processSteps },
};
export const typeOf = (lesson) => (TYPES[lesson.type] ? lesson.type : 'scene');
// 这份课件要经过哪些步骤（按顺序）。
export const stagesOf = (lesson) => Object.keys(TYPES[typeOf(lesson)].steps(lesson, '', () => {}));

// 生成课件。lesson.done 记录已完成的步骤，失败后再次调用会从没完成的那一步接着做，
// 不会重复为已经成功的生图、拆分付费。
export async function buildLesson(lesson, dir, save) {
  lesson.done ||= {};
  lesson.timings ||= {};
  delete lesson.error;
  delete lesson.failedAt;

  const steps = TYPES[typeOf(lesson)].steps(lesson, dir, save);
  for (const [name, run] of Object.entries(steps)) {
    if (lesson.done[name]) continue;
    lesson.status = name;
    save();
    const t = Date.now();
    await run();
    lesson.timings[name] = Math.round((lesson.timings[name] || 0) * 10 + (Date.now() - t) / 100) / 10;
    lesson.done[name] = true;
    save();
  }
  lesson.status = 'ready';
  save();
}

// “互动场景”课件：画一张场景图，把里面的每个对象拆成图层，再写知识卡和分类。
function sceneSteps(lesson, dir) {
  return {
    // 1. 策划场景
    async planning() {
      const plan = await chatJSON(PLAN_SYSTEM, `${brief(lesson, 'plan')}\n对象数量：${lesson.count}`);
      if (!Array.isArray(plan.objects) || !plan.objects.length || !plan.imagePrompt) throw new Error('场景策划结果不完整');
      lesson.title = String(plan.title || lesson.topic).slice(0, 30);
      lesson.intro = String(plan.intro || '');
      lesson.objects = plan.objects.map(String);
      lesson.imagePrompt = String(plan.imagePrompt);
    },

    // 2. 生成场景图
    async drawing() {
      await drawTo(dir, 'scene.png', lesson.imagePrompt);
      lesson.scene = 'scene.png';
    },

    // 3. 图层拆分
    async splitting() {
      Object.assign(
        lesson,
        await splitLayers(dir, {
          prompt: `把以下每个对象各拆分为一个完整的独立图层：${lesson.objects.join('、')}。保留各对象的造型、颜色、描边和原位置；其余元素统一保留在底图，并自然补全移除对象后的区域。`,
          maxImages: lesson.count + 6,
        }),
      );
    },

    // 4. 写知识卡
    async writing() {
      const list = lesson.layers.map((l) => ({ id: l.id, name: l.rawName, description: l.rawDescription }));
      const out = await chatJSON(
        CARD_SYSTEM,
        [
          { type: 'image_url', image_url: { url: await previewDataUrl(path.join(dir, lesson.scene)) } },
          {
            type: 'text',
            text: `${brief(lesson, 'card')}\n策划时计划的对象：${lesson.objects.join('、')}\n图层列表：${JSON.stringify(list)}`,
          },
        ],
        CARD_MODEL,
      );
      const cards = Array.isArray(out.layers) ? out.layers : [];
      if (!cards.length) throw new Error('知识卡内容为空');
      for (const l of lesson.layers) {
        const c = cards.find((x) => Number(x.id) === l.id);
        l.isObject = c ? c.isObject !== false && !!c.name : true;
        l.name = String(c?.name || l.rawName || `对象 ${l.id}`);
        l.fact = String(c?.fact || l.rawDescription || '');
        l.clue = String(c?.clue || '');
        if (typeof c?.inAir === 'boolean') l.inAir = c.inAir; // 立体书用它决定纸片立在地上还是撑在半空
      }
      // 分类活动是附加玩法，失败不影响课件其余部分
      try {
        await classifyLesson(lesson);
      } catch (e) {
        console.warn(`[${lesson.id}] 分类数据生成失败：`, e.message);
      }
    },

    // 5. 压缩图片
    packing: () => packLayers(dir, lesson),
  };
}
