// Windows 更新协议互操作测试。由 aegis-link 的 TestChromium 启动，
// 只读取隔离工作目录里的临时公钥和制品，绝不写注册表或运行被验证文件。
#include <iostream>
#include <string>
#include <vector>

#include "base/at_exit.h"
#include "base/command_line.h"
#include "base/containers/span.h"
#include "base/files/file_path.h"
#include "base/files/file_util.h"
#include "base/strings/string_number_conversions.h"
#include "components/client_update_protocol/cup.h"
#include "components/crx_file/crx_verifier.h"
#include "components/update_client/protocol_definition.h"
#include "components/update_client/protocol_parser_json.h"
#include "components/update_client/protocol_serializer_json.h"

namespace {
// 同步文件交接由标准流控制，避免命令行长度与文本模式换行影响验签。
bool CheckExchange() {
  std::string key;
  std::string pin;
  if (!base::ReadFileToString(base::FilePath(L"cup.der"), &key) ||
      !base::ReadFileToString(base::FilePath(L"crx.hash"), &pin) ||
      pin.size() != 32u) {
    return false;
  }
  update_client::protocol_request::Request request;
  request.protocol_version = "4.0";
  request.arch = "x64";
  request.os.platform = "win";
  request.os.arch = "x86_64";
  request.is_machine = true;
  auto& browser = request.apps.emplace_back();
  browser.app_id = "{be9ee2aa-0aa9-45a5-b83b-258214a6f60c}";
  browser.version = "12.0.0.547";
  browser.update_check.emplace();
  const auto body = update_client::ProtocolSerializerJSON().Serialize(request);
  if (!base::WriteFile(base::FilePath(L"request.json"), body)) {
    return false;
  }

  client_update_protocol::Cup cup(1, base::as_byte_span(key));
  std::cout << cup.PrepareRequestParameters(body) << std::endl;
  std::string proof;
  std::string response;
  if (!std::getline(std::cin, proof) ||
      !base::ReadFileToString(base::FilePath(L"response.json"), &response) ||
      !cup.ValidateResponse(response, proof) ||
      cup.ValidateResponse(response + " ", proof)) {
    return false;
  }
  const auto result = update_client::ProtocolParserJSON::ParseJSON(response);
  if (!result.has_value() || result->apps.size() != 1) {
    return false;
  }
  const auto& app = result->apps.front();
  if (app.status != "ok" || app.app_id != browser.app_id ||
      app.nextversion != base::Version("12.0.0.548") ||
      app.pipelines.size() != 1) {
    return false;
  }
  const auto& ops = app.pipelines.front().operations;
  std::vector<uint8_t> digest;
  if (ops.size() != 2 || ops.front().type != "download" ||
      ops.front().urls.size() != 1 || ops.front().size <= 0 ||
      ops.front().urls.front().spec() !=
          "https://browser.hostacc.com/download/" + ops.front().sha256_out +
              ".crx" ||
      ops.back().type != "crx3" || ops.back().path != "mini_installer.exe" ||
      ops.back().arguments !=
          "--silent --do-not-launch-chrome --aegis-update --system-level" ||
      ops.front().sha256_out != ops.back().sha256_in ||
      !base::HexStringToBytes(ops.front().sha256_out, &digest) ||
      digest.size() != 32u) {
    return false;
  }
  // 正确的文件摘要不能替代发行者身份，错误公钥必须验签失败。
  auto verify = [&digest](const std::vector<uint8_t>& required) {
    return crx_file::Verify(base::FilePath(L"package.crx"),
                            crx_file::VerifierFormat::CRX3, {required}, digest,
                            nullptr, nullptr,
                            nullptr) == crx_file::VerifierResult::OK_FULL;
  };
  std::vector<uint8_t> publisher(pin.begin(), pin.end());
  if (!verify(publisher)) {
    return false;
  }
  publisher.front() ^= 1;
  return !verify(publisher);
}
}  // namespace

int main() {
  base::AtExitManager exit_manager;
  base::CommandLine::Init(0, nullptr);
  return CheckExchange() ? 0 : 1;
}
