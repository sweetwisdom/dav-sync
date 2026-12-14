package main

import (
	"bytes"
	"unsafe"

	"golang.org/x/sys/windows"
)

// Bind the protected password to the Windows user and the configured endpoint.
func protect(c Connection, data []byte, decrypt bool) ([]byte, error) {
	blob := func(b []byte) windows.DataBlob {
		return windows.DataBlob{Size: uint32(len(b)), Data: unsafe.SliceData(b)}
	}
	in := blob(data)
	// Keep the original WebDAV entropy so existing passwords remain readable.
	key := c.ID + "\x00" + c.URL + "\x00" + c.Username
	if c.Protocol == AList {
		key += "\x00alist"
	}
	entropy := blob([]byte(key))
	var out windows.DataBlob
	var err error
	if decrypt {
		err = windows.CryptUnprotectData(&in, nil, &entropy, 0, nil, windows.CRYPTPROTECT_UI_FORBIDDEN, &out)
	} else {
		err = windows.CryptProtectData(&in, nil, &entropy, 0, nil, windows.CRYPTPROTECT_UI_FORBIDDEN, &out)
	}
	if err != nil {
		return nil, err
	}
	defer windows.LocalFree(windows.Handle(unsafe.Pointer(out.Data)))
	return bytes.Clone(unsafe.Slice(out.Data, out.Size)), nil
}
