// 预设课程结构与标签体系 (Class Presets & Taxonomies)
window.APP_PRESETS = {
  // 课堂模式内置课程 (单位: 秒; type: 'pose' | 'break')
  CLASS_PRESETS: [
    {
      id: "30m",
      label: "30 minutes (30分钟)",
      segments: [
        { type: "pose", count: 10, duration: 30 },
        { type: "pose", count: 5, duration: 60 },
        { type: "pose", count: 2, duration: 300 },
        { type: "pose", count: 1, duration: 600 }
      ]
    },
    {
      id: "1h",
      label: "1 hour (1小时)",
      segments: [
        { type: "pose", count: 10, duration: 30 },
        { type: "pose", count: 5, duration: 60 },
        { type: "pose", count: 4, duration: 300 },
        { type: "pose", count: 1, duration: 600 },
        { type: "pose", count: 1, duration: 1200 }
      ]
    },
    {
      id: "1h30m",
      label: "1 hour 30 minutes (1.5小时)",
      segments: [
        { type: "pose", count: 10, duration: 30 },
        { type: "pose", count: 5, duration: 60 },
        { type: "pose", count: 4, duration: 300 },
        { type: "break", count: 1, duration: 300 },
        { type: "pose", count: 2, duration: 600 },
        { type: "pose", count: 1, duration: 2100 }
      ]
    },
    {
      id: "2h",
      label: "2 hours (2小时)",
      segments: [
        { type: "pose", count: 10, duration: 30 },
        { type: "pose", count: 5, duration: 60 },
        { type: "pose", count: 4, duration: 300 },
        { type: "break", count: 1, duration: 600 },
        { type: "pose", count: 2, duration: 600 },
        { type: "pose", count: 2, duration: 1800 }
      ]
    },
    {
      id: "3h",
      label: "3 hours (3小时)",
      segments: [
        { type: "pose", count: 10, duration: 30 },
        { type: "pose", count: 5, duration: 60 },
        { type: "pose", count: 4, duration: 300 },
        { type: "break", count: 1, duration: 600 },
        { type: "pose", count: 3, duration: 600 },
        { type: "pose", count: 1, duration: 1800 },
        { type: "break", count: 1, duration: 600 },
        { type: "pose", count: 2, duration: 2100 }
      ]
    },
    {
      id: "6h",
      label: "6 hours (6小时)",
      segments: [
        { type: "pose", count: 10, duration: 30 },
        { type: "pose", count: 5, duration: 60 },
        { type: "pose", count: 4, duration: 300 },
        { type: "break", count: 1, duration: 600 },
        { type: "pose", count: 4, duration: 600 },
        { type: "pose", count: 2, duration: 1800 },
        { type: "break", count: 1, duration: 1800 },
        { type: "pose", count: 2, duration: 2700 },
        { type: "break", count: 1, duration: 600 },
        { type: "pose", count: 2, duration: 3600 }
      ]
    }
  ],

  // 精细分类标签 (Precision Categories)
  PRECISION_TAXONOMIES: [
    "Adorkastock",
    "圈轮标识",
    "腿毛",
    "动感"
  ],

  TAXONOMY_LABELS_ZH: {},

  // 根据文件路径关键词自动推测初始标签
  inferTagsFromPath(relativePath) {
    const lower = relativePath.toLowerCase();
    let clothing = "covered";
    if (/(^|[\/_\-\s])(nude|naked|裸体|人体裸|无遮挡)([\/_\-\s.]|$)/i.test(lower)) {
      clothing = "nude";
    } else if (/(^|[\/_\-\s])(clothed|covered|costume|着装|服装|衣服)([\/_\-\s.]|$)/i.test(lower)) {
      clothing = "covered";
    }

    let gender = "female";
    if (/(^|[\/_\-\s])(male|man|men|boy|男)([\/_\-\s.]|$)/i.test(lower)) {
      gender = "male";
    } else if (/(^|[\/_\-\s])(nonbinary|non-binary|nb|中性)([\/_\-\s.]|$)/i.test(lower)) {
      gender = "nonbinary";
    } else if (/(^|[\/_\-\s])(female|woman|women|girl|女)([\/_\-\s.]|$)/i.test(lower)) {
      gender = "female";
    }

    let age = "adult";
    if (/(^|[\/_\-\s])(baby|infant|婴儿)([\/_\-\s.]|$)/i.test(lower)) age = "baby";
    else if (/(^|[\/_\-\s])(child|kid|儿童)([\/_\-\s.]|$)/i.test(lower)) age = "child";
    else if (/(^|[\/_\-\s])(teen|youth|青少年)([\/_\-\s.]|$)/i.test(lower)) age = "teen";

    const taxonomies = [];
    // 1) 将所在子目录名称默认作为精细标签（过滤掉 images / raw_images / demo 等通用根名）
    const parts = relativePath.replace(/\\/g, "/").split("/");
    if (parts.length > 1) {
      const folderParts = parts.slice(0, -1);
      for (const seg of folderParts) {
        const clean = seg.trim();
        if (!clean || /^(images|raw_images|demo|\(根目录\))$/i.test(clean)) continue;
        if (!taxonomies.includes(clean)) taxonomies.push(clean);
      }
    }

    return { clothing, gender, age, taxonomies };
  }
};
