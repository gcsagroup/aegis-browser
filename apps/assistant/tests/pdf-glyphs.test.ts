import assert from 'node:assert/strict';
import {test} from 'node:test';
import fontkit from '@pdf-lib/fontkit';
import {PDFDocument,PDFName,PDFDict,PDFArray,PDFRawStream,decodePDFRawStream} from 'pdf-lib';
import {fileCodec} from '../src/files/codec.ts';

// Text extraction uses ToUnicode even when embedded outlines are corrupt. The
// real regression therefore follows that mapping to the actual drawn glyphs;
// independent PDFium/Poppler pixel checks cover appearance in acceptance.
test('generated Chinese PDF has drawable embedded glyphs for names, dates and numbers',{timeout:30000},async()=>{
  const made=await fileCodec({operation:'generate',format:'pdf',content:'# 青竹项目摘要\n\n负责人：陈秋\n\n最终交付日期：2026年12月15日\n\n总预算：3820元。'},AbortSignal.timeout(20000));
  assert.ok('data'in made);
  const pdf=await PDFDocument.load(made.data),expected=new Set('负责人陈秋2026年月15日3820'),found=new Set<string>();
  for(const page of pdf.getPages()){
    const fonts=page.node.Resources()?.lookup(PDFName.of('Font'),PDFDict);assert.ok(fonts);
    for(const [,reference] of fonts.entries()){
      const font=pdf.context.lookup(reference,PDFDict),children=font.lookupMaybe(PDFName.of('DescendantFonts'),PDFArray);if(!children)continue;
      const child=children.lookup(0,PDFDict),descriptor=child.lookup(PDFName.of('FontDescriptor'),PDFDict);
      const program=descriptor.lookup(PDFName.of('FontFile2'));assert.ok(program instanceof PDFRawStream);
      const face=fontkit.create(decodePDFRawStream(program).decode());
      const map=child.lookup(PDFName.of('CIDToGIDMap'));
      const identity=map instanceof PDFName&&map.decodeText()==='Identity';
      assert.ok(identity||map instanceof PDFRawStream,'TrueType CIDs need an actual glyph mapping');
      const gids=map instanceof PDFRawStream?decodePDFRawStream(map).decode():undefined;
      const unicodeStream=font.lookup(PDFName.of('ToUnicode'));assert.ok(unicodeStream instanceof PDFRawStream);
      const unicode=Buffer.from(decodePDFRawStream(unicodeStream).decode()).toString('ascii');
      for(const match of unicode.matchAll(/<([0-9a-f]{4})>\s+<([0-9a-f]{4})>/gi)){
        const char=String.fromCharCode(parseInt(match[2]!,16));if(!expected.has(char))continue;
        const cid=parseInt(match[1]!,16);if(gids)assert.ok(cid*2+1<gids.length);
        const id=identity?cid:gids![cid*2]!*256+gids![cid*2+1]!;
        const glyph=face.getGlyph(id),path=glyph.path.toSVG();assert.ok(path.length>0,`No visible outline for ${char}`);
        assert.ok(Number.isFinite(glyph.path.bbox.width)&&glyph.path.bbox.width>0,`Invalid outline bounds for ${char}`);
        found.add(char);
      }
    }
  }
  assert.deepEqual(found,expected,'all representative names, dates and digits must be drawable');
});
