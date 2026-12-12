// Copyright (c) 2026. 千诚. Licensed under GPL v3

let activeHostOwner: symbol | null = null;

export function claimSonnerHost(owner: symbol): boolean {
    if (activeHostOwner === null) {
        activeHostOwner = owner;
        return true;
    }
    return activeHostOwner === owner;
}

export function releaseSonnerHost(owner: symbol): void {
    if (activeHostOwner === owner) {
        activeHostOwner = null;
    }
}

export function hasSonnerHost(): boolean {
    return activeHostOwner !== null;
}
