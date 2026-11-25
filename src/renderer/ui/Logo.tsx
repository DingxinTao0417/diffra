// The logo of the design kit (the masters in ../assets/logo/) drawn inline: the folded-ribbon D in its gradients, and
// the horizontal lockup, whose wordmark takes the text color the stylesheet gives it. Each drawing names its own
// gradients: ids are global to the document, and a second logo would otherwise paint with the first one's.
import { useId } from "react";

/** The symbol, `size` pixels square; below 48 pixels the kit's small version, which fills the square more. */
export function LogoSymbol({ size }: { size: number }) {
	return (
		<svg className="logo" width={size} height={size} viewBox="0 0 256 256" aria-hidden="true">
			<SymbolShapes transform={size < 48 ? "translate(128 128) scale(1.1) translate(-128 -128)" : undefined} />
		</svg>
	);
}

/** The symbol and the wordmark side by side (diffra-logo-horizontal-color.svg), `height` pixels high. */
export function LogoLockup({ height }: { height: number }) {
	return (
		<svg
			className="logo-lockup"
			width={(height * 744) / 208}
			height={height}
			viewBox="0 0 744 208"
			role="img"
			aria-label="Diffra"
		>
			<SymbolShapes transform="translate(-44 -24)" />
			<path
				fill="currentColor"
				fillRule="evenodd"
				d="M224 34H258A72 70 0 0 1 258 174H224ZM248 56H258A48 48 0 0 1 258 152H248ZM744 122A53 53 0 1 1 638 122A53 53 0 1 1 744 122ZM720 122A29 29 0 1 0 662 122A29 29 0 1 0 720 122Z"
			/>
			<path
				fill="currentColor"
				d="M360 70H384V174H360ZM360 34H384V58H360ZM424 174V66A42 42 0 0 1 466 24H478V46H466A18 20 0 0 0 448 66V174ZM488 174V66A42 42 0 0 1 530 24H554V46H530A18 20 0 0 0 512 66V174ZM410 70H540V92H410ZM558 70H582V174H558ZM558 114A44 44 0 0 1 602 70H628V92H602A20 22 0 0 0 582 114ZM720 70H744V174H720Z"
			/>
		</svg>
	);
}

// diffra-symbol-color.svg's gradients and its three shapes: the face, the shade the fold casts, the fold.
function SymbolShapes({ transform }: { transform: string | undefined }) {
	const id = useId();
	return (
		<>
			<defs>
				<linearGradient id={`${id}face`} gradientUnits="userSpaceOnUse" x1="44" y1="24" x2="212" y2="232">
					<stop offset="0" stopColor="#FF6FB5" />
					<stop offset="0.38" stopColor="#A78BFA" />
					<stop offset="0.68" stopColor="#5865F2" />
					<stop offset="1" stopColor="#4FE3FF" />
				</linearGradient>
				<linearGradient id={`${id}fold`} gradientUnits="userSpaceOnUse" x1="137" y1="82" x2="84" y2="192">
					<stop offset="0" stopColor="#14104F" />
					<stop offset="0.6" stopColor="#2A2490" />
					<stop offset="1" stopColor="#4338CA" />
				</linearGradient>
				<linearGradient id={`${id}shade`} gradientUnits="userSpaceOnUse" x1="0" y1="138" x2="0" y2="202">
					<stop offset="0" stopColor="#14104F" stopOpacity="0.75" />
					<stop offset="1" stopColor="#14104F" stopOpacity="0" />
				</linearGradient>
			</defs>
			<g transform={transform}>
				<path
					fill={`url(#${id}face)`}
					d="M60 24H124A88 104 0 0 1 124 232H64Q120 180 170 132Q124 88 84 60C136 110 130 156 44 232V40A16 16 0 0 1 60 24Z"
				/>
				<path fill={`url(#${id}shade)`} d="M64 232Q120 180 170 132L205.43 167.42A88 104 0 0 1 124 232H64Z" />
				<path fill={`url(#${id}fold)`} d="M84 60C136 110 130 156 44 232Q108 172 170 132Q124 88 84 60Z" />
			</g>
		</>
	);
}
