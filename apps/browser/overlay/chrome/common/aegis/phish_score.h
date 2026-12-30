// Copyright 2026 GCSA
// Intended path: chrome/common/aegis/phish_score.h
// 与 packages/core 同步网址和页面评分。威胁情报及拦截动作由调用方处理。

#ifndef CHROME_COMMON_AEGIS_PHISH_SCORE_H_
#define CHROME_COMMON_AEGIS_PHISH_SCORE_H_

#include <string>
#include <vector>

class GURL;

namespace aegis {

inline constexpr int kPhishBlockThreshold = 55;

struct PhishReason {
  std::string code;
  int weight = 0;
  std::string detail;
};

// 评分理由只描述命中的规则，另存页面检测所需的原始网址特征。
struct PhishAssessment {
  int score = 0;
  bool should_block = false;
  std::vector<PhishReason> reasons;
  // 局域网 IP 不计网址分，仍须检查页面文本和密码表单。
  bool is_ip_literal = false;
};

struct PageSignals {
  std::string title;
  std::string text_sample;
  int password_fields = 0;
  int forms = 0;
  int cross_site_form_actions = 0;
};

// 仅评估网址，达到阈值时建议拦截。局域网 IP 不单独加分，种子名单由调用方检查。
PhishAssessment AssessPhishingUrl(const GURL& url);

// 保留主机类型并叠加紧迫文案、密码表单等页面线索和轻量模型评分。
PhishAssessment ApplyPageSignals(PhishAssessment assessment,
                                 const PageSignals& page);

}  // namespace aegis

#endif  // CHROME_COMMON_AEGIS_PHISH_SCORE_H_
