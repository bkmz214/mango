// x86 Unicode NSIS. Keep native button state, accessibility and keyboard handling.
#define UNICODE
#include <windows.h>
#include <commctrl.h>
#pragma comment(linker, "/export:Apply=_Apply")
#define BG RGB(16,16,20)
#define INK RGB(255,249,242)
#define ACCENT RGB(171,143,255)

static void drawButton(HWND w, HDC dc, BOOL check) {
    RECT r;
    GetClientRect(w, &r);
    WCHAR text[512];
    GetWindowText(w, text, 512);
    int saved = SaveDC(dc);
    int state = (int)SendMessage(w, BM_GETSTATE, 0, 0);
    BOOL enabled = IsWindowEnabled(w);
    BOOL primary = !check && GetDlgCtrlID(w) == IDOK;
    int unit = max(1, GetDeviceCaps(dc, LOGPIXELSX) / 96);
    SelectObject(dc, GetStockObject(DC_BRUSH));
    SelectObject(dc, GetStockObject(NULL_PEN));
    SetDCBrushColor(dc, BG);
    FillRect(dc, &r, GetStockObject(DC_BRUSH));
    SelectObject(dc, (HFONT)SendMessage(w, WM_GETFONT, 0, 0));
    SetBkMode(dc, TRANSPARENT);
    SetTextColor(dc, !enabled ? RGB(155,151,170) : primary ? BG : INK);
    UINT format = DT_VCENTER | DT_SINGLELINE | DT_END_ELLIPSIS;
    if (SendMessage(w, WM_QUERYUISTATE, 0, 0) & UISF_HIDEACCEL) format |= DT_HIDEPREFIX;
    if (check) {
        int s = min(r.bottom, MulDiv(14, GetDeviceCaps(dc, LOGPIXELSX), 96));
        int y = (r.bottom-s)/2;
        SetDCBrushColor(dc, ACCENT);
        RoundRect(dc, 0, y, s, y+s, 5*unit, 5*unit);
        if (state & BST_CHECKED) {
            HPEN pen = CreatePen(PS_SOLID, max(2,s/7), BG);
            HGDIOBJ old = SelectObject(dc, pen);
            MoveToEx(dc,s/5,y+s/2,NULL); LineTo(dc,s*2/5,y+s*7/10); LineTo(dc,s*4/5,y+s*3/10);
            SelectObject(dc,old); DeleteObject(pen);
        } else {
            SetDCBrushColor(dc, BG);
            RoundRect(dc,unit,y+unit,s-unit,y+s-unit,3*unit,3*unit);
        }
        r.left += s + s/2;
    } else {
        SetDCBrushColor(dc, !enabled ? RGB(35,34,42) : primary ? ((state & BST_PUSHED) ? RGB(144,116,230) : ACCENT) : RGB(54,51,65));
        RoundRect(dc,0,0,r.right,r.bottom,r.bottom/2,r.bottom/2);
        format |= DT_CENTER;
    }
    DrawText(dc,text,-1,&r,format);
    if (GetFocus()==w && !(SendMessage(w,WM_QUERYUISTATE,0,0)&UISF_HIDEFOCUS)) {
        InflateRect(&r,-2*unit,-unit); DrawFocusRect(dc,&r);
    }
    RestoreDC(dc,saved);
}

static LRESULT CALLBACK paint(HWND w, UINT msg, WPARAM wp, LPARAM lp, UINT_PTR id, DWORD_PTR check) {
    if (msg == WM_PAINT) {
        PAINTSTRUCT ps;
        HDC dc = BeginPaint(w,&ps);
        drawButton(w,dc,(BOOL)check);
        EndPaint(w,&ps);
        return 0;
    }
    if (msg == WM_PRINTCLIENT) { drawButton(w,(HDC)wp,(BOOL)check); return 0; }
    if (msg == WM_NCDESTROY) RemoveWindowSubclass(w,paint,id);
    LRESULT result = DefSubclassProc(w,msg,wp,lp);
    if (msg == BM_SETCHECK || msg == BM_SETSTATE || msg == WM_ENABLE || msg == WM_SETTEXT || msg == WM_SETFOCUS || msg == WM_KILLFOCUS || msg == WM_UPDATEUISTATE || msg == BM_SETSTYLE)
        InvalidateRect(w,NULL,FALSE);
    return result;
}

static BOOL CALLBACK findChecks(HWND w, LPARAM unused) {
    WCHAR cls[32];
    GetClassName(w,cls,32);
    int style = GetWindowLong(w,GWL_STYLE) & BS_TYPEMASK;
    DWORD_PTR data;
    if (!lstrcmpi(cls,L"Button") && (style==BS_AUTOCHECKBOX || style==BS_CHECKBOX) && !GetWindowSubclass(w,paint,1,&data)) {
        SetWindowSubclass(w,paint,1,TRUE);
        InvalidateRect(w,NULL,TRUE);
    }
    return TRUE;
}

static LRESULT CALLBACK wizard(HWND w, UINT msg, WPARAM wp, LPARAM lp, UINT_PTR id, DWORD_PTR data) {
    if (msg==WM_ERASEBKGND) {
        RECT r; GetClientRect(w,&r);
        COLORREF old = SetDCBrushColor((HDC)wp,BG);
        FillRect((HDC)wp,&r,GetStockObject(DC_BRUSH));
        SetDCBrushColor((HDC)wp,old);
        return TRUE;
    }
    if (msg==WM_PARENTNOTIFY && LOWORD(wp)==WM_CREATE) PostMessage(w,WM_APP+715,0,0);
    if (msg==WM_APP+715) { EnumChildWindows(w,findChecks,0); return 0; }
    if (msg==WM_NCDESTROY) RemoveWindowSubclass(w,wizard,id);
    return DefSubclassProc(w,msg,wp,lp);
}

void __cdecl Apply(HWND parent, int size, WCHAR *vars, void *stack, void *extra) {
    HIGHCONTRAST hc = {sizeof(hc)};
    if (SystemParametersInfo(SPI_GETHIGHCONTRAST,sizeof(hc),&hc,0) && (hc.dwFlags&HCF_HIGHCONTRASTON)) return;
    SetWindowSubclass(parent,wizard,1,0);
    for (int i=1;i<=3;i++) SetWindowSubclass(GetDlgItem(parent,i),paint,1,FALSE);
    EnumChildWindows(parent,findChecks,0);
}
