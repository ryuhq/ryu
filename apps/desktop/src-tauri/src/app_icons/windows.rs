//! Windows resolver: the shell's large icon for an executable, encoded as PNG
//! through WIC.

use super::{data_url, TimelineAppIconRequest};
use std::mem::size_of;
use std::os::windows::ffi::OsStrExt;

use windows::core::PCWSTR;
use windows::Win32::Graphics::Imaging::{
    CLSID_WICImagingFactory, GUID_ContainerFormatPng, GUID_WICPixelFormat32bppPBGRA,
    IWICImagingFactory, WICBitmapEncoderCacheInMemory,
};
use windows::Win32::Storage::FileSystem::FILE_FLAGS_AND_ATTRIBUTES;
use windows::Win32::System::Com::{
    CoCreateInstance, CoInitializeEx, CoUninitialize, CLSCTX_INPROC_SERVER,
    COINIT_APARTMENTTHREADED, STATFLAG_NONAME, STATSTG, STREAM_SEEK_SET,
};
use windows::Win32::UI::Shell::{SHGetFileInfoW, SHFILEINFOW, SHGFI_ICON, SHGFI_LARGEICON};
use windows::Win32::UI::WindowsAndMessaging::{DestroyIcon, HICON};

/// COM on the calling thread for as long as the value lives.
///
/// The command used to run on the main thread, where the window's event loop
/// had already initialized COM. A blocking-pool thread starts without it, and
/// both `SHGetFileInfoW` and WIC need it.
struct ComApartment {
    /// False when the thread already runs COM in the other threading model:
    /// the calls below work there too, and that initialization is not ours to
    /// undo.
    entered: bool,
}

impl ComApartment {
    fn enter() -> Self {
        let entered = unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED) }.is_ok();
        Self { entered }
    }
}

impl Drop for ComApartment {
    fn drop(&mut self) {
        if self.entered {
            unsafe { CoUninitialize() };
        }
    }
}

/// Native state for one batch of icons: COM is entered once and the WIC
/// factory is created once, where the old code did both again for every icon.
pub struct Session {
    // Declared before `_com` so the factory is released before COM is left
    // (fields drop in declaration order).
    factory: Option<IWICImagingFactory>,
    _com: ComApartment,
}

impl Session {
    pub fn start() -> Self {
        Self {
            factory: None,
            _com: ComApartment::enter(),
        }
    }

    pub fn resolve(&mut self, app: &TimelineAppIconRequest) -> Option<String> {
        let path = app
            .app_path
            .as_deref()
            .map(str::trim)
            .filter(|path| !path.is_empty())?;
        if path.contains('\0') {
            return None;
        }

        let wide: Vec<u16> = std::ffi::OsStr::new(path)
            .encode_wide()
            .chain(std::iter::once(0))
            .collect();
        let mut file_info = SHFILEINFOW::default();
        let found = unsafe {
            SHGetFileInfoW(
                PCWSTR(wide.as_ptr()),
                FILE_FLAGS_AND_ATTRIBUTES(0),
                Some(&mut file_info),
                size_of::<SHFILEINFOW>() as u32,
                SHGFI_ICON | SHGFI_LARGEICON,
            )
        };
        if found == 0 || file_info.hIcon.0.is_null() {
            return None;
        }

        let icon = unsafe { self.encode_icon(file_info.hIcon) };
        unsafe {
            let _ = DestroyIcon(file_info.hIcon);
        }
        icon.map(|bytes| data_url("image/png", &bytes))
    }

    /// The batch's WIC factory, created on first use. A failed creation is
    /// tried again for the next icon, as it was when every icon made its own.
    fn factory(&mut self) -> Option<&IWICImagingFactory> {
        if self.factory.is_none() {
            self.factory =
                unsafe { CoCreateInstance(&CLSID_WICImagingFactory, None, CLSCTX_INPROC_SERVER) }
                    .ok();
        }
        self.factory.as_ref()
    }

    unsafe fn encode_icon(&mut self, icon: HICON) -> Option<Vec<u8>> {
        let factory = self.factory()?;
        let bitmap = factory.CreateBitmapFromHICON(icon).ok()?;
        let stream = windows::Win32::UI::Shell::SHCreateMemStream(None)?;
        let encoder = factory
            .CreateEncoder(&GUID_ContainerFormatPng, std::ptr::null())
            .ok()?;
        encoder
            .Initialize(&stream, WICBitmapEncoderCacheInMemory)
            .ok()?;

        let mut frame = None;
        let mut options = None;
        encoder.CreateNewFrame(&mut frame, &mut options).ok()?;
        let frame = frame?;
        frame.Initialize(options.as_ref()).ok()?;

        let mut width = 0;
        let mut height = 0;
        bitmap.GetSize(&mut width, &mut height).ok()?;
        frame.SetSize(width, height).ok()?;
        let mut pixel_format = GUID_WICPixelFormat32bppPBGRA;
        frame.SetPixelFormat(&mut pixel_format).ok()?;
        frame.WriteSource(&bitmap, std::ptr::null()).ok()?;
        frame.Commit().ok()?;
        encoder.Commit().ok()?;

        let mut stat = STATSTG::default();
        stream.Stat(&mut stat, STATFLAG_NONAME).ok()?;
        stream.Seek(0, STREAM_SEEK_SET, None).ok()?;
        let size = usize::try_from(stat.cbSize).ok()?;
        if size == 0 {
            return None;
        }
        let mut bytes = vec![0u8; size];
        let mut read = 0u32;
        stream
            .Read(bytes.as_mut_ptr().cast(), size as u32, Some(&mut read))
            .ok()
            .ok()?;
        bytes.truncate(read as usize);
        Some(bytes)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn request(path: &str) -> TimelineAppIconRequest {
        TimelineAppIconRequest {
            app_path: Some(path.to_string()),
            bundle_id: None,
            key: "windows-session-test".to_string(),
            name: "Test".to_string(),
        }
    }

    #[test]
    fn a_missing_blank_or_malformed_path_has_no_icon() {
        let mut session = Session::start();
        assert_eq!(
            session.resolve(&request("/definitely/missing/application")),
            None
        );
        assert_eq!(session.resolve(&request("   ")), None);
        assert_eq!(session.resolve(&request("C:/a\0b.exe")), None);
    }

    #[test]
    fn one_session_encodes_several_icons_on_a_thread_without_com() {
        // A test thread starts without COM, like a blocking-pool thread.
        let root = std::env::var("SystemRoot").unwrap_or_else(|_| r"C:\Windows".to_string());
        let explorer = format!(r"{root}\explorer.exe");
        let mut session = Session::start();
        for _ in 0..2 {
            let url = session
                .resolve(&request(&explorer))
                .expect("explorer.exe has an icon");
            // `iVBORw0KGgo` is the PNG signature in base64.
            assert!(url.starts_with("data:image/png;base64,iVBORw0KGgo"));
        }
        assert!(session.factory.is_some());
    }
}
