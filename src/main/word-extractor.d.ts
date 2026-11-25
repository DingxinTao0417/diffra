// word-extractor ships no types: the part main uses reads the text of a legacy .doc file.
declare module "word-extractor" {
	class WordExtractor {
		extract(source: string | Buffer): Promise<{ getBody(): string }>;
	}
	export default WordExtractor;
}
