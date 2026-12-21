// Copyright 2026 GCSA
#import <CoreImage/CoreImage.h>
#import <Foundation/Foundation.h>
#import <Vision/Vision.h>

#include <algorithm>
#include <cstdint>
#include <string>
#include <vector>

#include "base/strings/sys_string_conversions.h"

namespace aegis {

namespace {

// Vision 有时把汉字之间一个字宽的留白读作“一”。只在字框中部整列
// 都接近不透明的白色时还原为空格，避免碰到邻字边缘或误删浅色横线。
NSString* CheckSpaces(VNRecognizedText* candidate, CIImage* image) {
  NSString* text = candidate.string;
  if (!image || ![text containsString:@"一"]) {
    return text;
  }
  auto is_han = [](unichar c) { return c >= 0x4e00 && c <= 0x9fff; };
  NSMutableString* checked = [text mutableCopy];
  CIContext* context = nil;
  for (NSUInteger i = 1; i + 1 < text.length; ++i) {
    if ([text characterAtIndex:i] != 0x4e00 ||
        !is_han([text characterAtIndex:i - 1]) ||
        !is_han([text characterAtIndex:i + 1])) {
      continue;
    }
    NSRange range = NSMakeRange(i, 1);
    VNRectangleObservation* glyph =
        [candidate boundingBoxForRange:range error:nullptr];
    CGRect box = VNImageRectForNormalizedRect(
        glyph.boundingBox, image.extent.size.width, image.extent.size.height);
    if (!CGRectContainsRect(image.extent, box) || box.size.width < 14 ||
        box.size.height < 14 || box.size.width > 160 || box.size.height > 160 ||
        box.size.width < box.size.height * 0.65 ||
        box.size.width > box.size.height * 1.4) {
      continue;
    }
    CGRect region = CGRectIntegral(CGRectInset(box, box.size.width * 0.16, 0));
    const size_t width = static_cast<size_t>(region.size.width);
    const size_t stride = width * 4;
    std::vector<uint8_t> pixels(stride * static_cast<size_t>(region.size.height));
    if (!context) {
      context = [CIContext contextWithOptions:@{
        kCIContextUseSoftwareRenderer : @YES
      }];
    }
    [context render:image
           toBitmap:pixels.data()
           rowBytes:stride
             bounds:region
             format:kCIFormatRGBA8
         colorSpace:nil];
    // 允许亮色背景和不透明通道在图像转换时的微小舍入偏差。
    if (std::ranges::all_of(pixels, [](uint8_t v) { return v >= 250; })) {
      [checked replaceCharactersInRange:range withString:@" "];
    }
  }
  return checked;
}

NSArray<NSString*>* ReadLines(VNImageRequestHandler* handler, CIImage* image) {
  VNRecognizeTextRequest* request = [[VNRecognizeTextRequest alloc] init];
  request.recognitionLevel = VNRequestTextRecognitionLevelAccurate;
  NSArray<NSString*>* supported =
      [request supportedRecognitionLanguagesAndReturnError:nullptr];
  NSMutableArray<NSString*>* languages = [NSMutableArray array];
  for (NSString* language in @[ @"zh-Hans", @"zh-Hant", @"en-US" ]) {
    if ([supported containsObject:language]) {
      [languages addObject:language];
    }
  }
  if (languages.count) {
    request.recognitionLanguages = languages;
  }
  if (![handler performRequests:@[ request ] error:nullptr]) {
    return nil;
  }
  NSMutableArray<NSString*>* lines = [NSMutableArray array];
  for (VNRecognizedTextObservation* line in request.results) {
    NSString* text = CheckSpaces([line topCandidates:1].firstObject, image);
    if (text.length) {
      [lines addObject:text];
    }
  }
  return lines;
}

// 只有扩展区汉字需要核对。两种缩放均读成相同一行，且其余文字
// 逐字一致时才采纳，避免改动与分割、数字或标点有关的差异。
NSString* CheckLine(NSString* original,
                    NSString* first,
                    NSString* second,
                    NSCharacterSet* extended) {
  NSRange range = [original rangeOfCharacterFromSet:extended];
  if (range.location == NSNotFound || range.length != 2 || first.length < 3 ||
      original.length != first.length + 1 || ![first isEqualToString:second] ||
      range.location >= first.length) {
    return original;
  }
  unichar c = [first characterAtIndex:range.location];
  if (c < 0x4e00 || c > 0x9fff) {
    return original;
  }
  NSString* candidate = [NSString stringWithCharacters:&c length:1];
  NSString* replaced = [original stringByReplacingCharactersInRange:range
                                                         withString:candidate];
  return [first isEqualToString:replaced] ? first : original;
}

}  // namespace

std::string RecognizeCaptureWithVision(std::string png) {
  @autoreleasepool {
    NSData* data = [NSData dataWithBytes:png.data() length:png.size()];
    CIImage* image = [CIImage imageWithData:data];
    NSArray<NSString*>* lines =
        ReadLines([[VNImageRequestHandler alloc] initWithData:data
                                                      options:@{}], image);
    if (!lines.count) {
      return {};
    }
    NSString* text = [lines componentsJoinedByString:@"\n"];
    NSCharacterSet* extended = [NSCharacterSet
        characterSetWithRange:NSMakeRange(0x20000, 0x323b0 - 0x20000)];
    if ([text rangeOfCharacterFromSet:extended].location == NSNotFound) {
      return base::SysNSStringToUTF8(text);
    }
    if (!image) {
      return base::SysNSStringToUTF8(text);
    }
    auto reduced = [image](CGFloat scale) {
      CIImage* resized = [image
          imageByApplyingTransform:CGAffineTransformMakeScale(scale, scale)];
      return ReadLines([[VNImageRequestHandler alloc] initWithCIImage:resized
                                                              options:@{}], nil);
    };
    NSArray<NSString*>* first = reduced(0.8);
    NSArray<NSString*>* second = reduced(0.7);
    if (first.count != lines.count || second.count != lines.count) {
      return base::SysNSStringToUTF8(text);
    }
    NSMutableArray<NSString*>* checked = [lines mutableCopy];
    for (NSUInteger i = 0; i < lines.count; ++i) {
      checked[i] = CheckLine(lines[i], first[i], second[i], extended);
    }
    return base::SysNSStringToUTF8([checked componentsJoinedByString:@"\n"]);
  }
}

}  // namespace aegis
