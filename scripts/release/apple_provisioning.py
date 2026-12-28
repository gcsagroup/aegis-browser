"""校验 Apple 为 iOS 和 macOS 签发的描述文件。"""
import ctypes
import plistlib
import sys


def verified_profile(raw, *, macos=False):
    """用 Apple 对应平台的描述文件签发策略验证 CMS，再读取受签名保护的字段。"""
    if sys.platform != 'darwin' or not raw or len(raw) > 5 * 1024 * 1024:
        raise ValueError('Apple provisioning profile trust verification requires macOS and bounded CMS data')
    core = ctypes.CDLL('/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation')
    security = ctypes.CDLL('/System/Library/Frameworks/Security.framework/Security')
    try:
        policy_factory = (security.SecPolicyCreateOSXProvisioningProfileSigning if macos
                          else security.SecPolicyCreateiPhoneProvisioningProfileSigning)
        verify_cms = security.SecCMSVerifyCopyDataAndAttributes
    except AttributeError:
        raise ValueError('Required Apple provisioning verification policy is unavailable') from None
    core.CFDataCreate.argtypes = [ctypes.c_void_p, ctypes.c_void_p, ctypes.c_long]
    core.CFDataCreate.restype = ctypes.c_void_p
    core.CFDataGetLength.argtypes = [ctypes.c_void_p]
    core.CFDataGetLength.restype = ctypes.c_long
    core.CFDataGetBytePtr.argtypes = [ctypes.c_void_p]
    core.CFDataGetBytePtr.restype = ctypes.c_void_p
    core.CFRelease.argtypes = [ctypes.c_void_p]
    core.CFRelease.restype = None
    policy_factory.argtypes = []
    policy_factory.restype = ctypes.c_void_p
    verify_cms.argtypes = [ctypes.c_void_p] * 6
    verify_cms.restype = ctypes.c_int
    data, policy, content = None, None, ctypes.c_void_p()
    try:
        data = core.CFDataCreate(None, ctypes.create_string_buffer(raw), len(raw))
        policy = policy_factory()
        if not data or not policy:
            raise ValueError('Apple provisioning verification policy could not be created')
        # 显式指定 Apple 策略并让系统立即判断签名者是否可信。
        status = verify_cms(data, None, policy, None, ctypes.byref(content), None)
        if status or not content:
            raise ValueError('Apple provisioning CMS signature or signer trust failed')
        length, pointer = core.CFDataGetLength(content), core.CFDataGetBytePtr(content)
        if not pointer or not 0 < length <= 5 * 1024 * 1024:
            raise ValueError('Invalid verified provisioning content')
        return plistlib.loads(ctypes.string_at(pointer, length))
    finally:
        for reference in [content, policy, data]:
            if reference:
                core.CFRelease(reference)
