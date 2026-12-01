/** 遠近感を残しつつ、奥のセルが手前に隠れにくい画角。 */
export const CAMERA_FOV_DEG = 36;
export const DEFAULT_DISTANCE = 8.6;
export const MIN_DISTANCE = 6;
export const MAX_DISTANCE = 20;
/** 立方体の3辺がすべて見える斜めの向き。 */
export const DEFAULT_ROTATION = Object.freeze([0.35, -0.55, 0.04]);
/** セルの間隔によらず、立方体の一辺を同じ長さに揃える。 */
export const CUBE_EDGE = 3;

/**
 * 縦長の画面でも立方体が左右に収まるよう、距離を縦横比で伸ばす。
 *
 * @param {number} distance
 * @param {number} aspect
 */
export function cameraDepth(distance, aspect) {
	return distance * Math.max(1, 1 / aspect);
}
