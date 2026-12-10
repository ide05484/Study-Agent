// 맨 아래에서 이만큼(px) 안이면 맨 아래에 있는 것으로 본다
const NEAR_BOTTOM_PX = 80

interface ScrollPosition {
  scrollTop: number
  clientHeight: number
  scrollHeight: number
}

// 스크롤 영역이 맨 아래 근처인지. 위로 올려 읽는 중이면 거짓이다
export function isNearBottom({ scrollTop, clientHeight, scrollHeight }: ScrollPosition): boolean {
  return scrollHeight - scrollTop - clientHeight <= NEAR_BOTTOM_PX
}
